import {webBridge,webChoice} from './candle-web.js';
import {candleAnswers,candleContext} from './candle-answers.js';
import {macRoute,mountNativeModels} from './candle-mac.js';
import {localChoice} from './local-choice.js';
import {mountCandleStorage} from './candle-store.js';
// VideoBench · client-side FrameAlign comparison. Saving a result in this browser is optional.
import { validBrowserPair, reviewDraft, savedReview, nativeReview, mountTrial, mountFindingPlan, gapEvidence, drawGapSheet, askGapModel, mountModelSetup, nativeNoteKey, nativeNotes } from './experiment.js?v=studio170';
import { mountBrowserModel, packetScan, reportSections, measurementRows, describeReading, fieldQuestion, measuredSummary, reportOverview, reportFacts, reportSources, measuredAnswer, transportErrorAnswer, transportErrorReading, directReportAnswer } from './gsi-browser.js?v=studio170';
import { jointReading, jointReply, reportRequest, missingReading, previewRequest, validGuidance, reviewConnection, mountModelActivity, mountLocalService, mountPairedService, browserAnswer, appleAnswer } from './report-model.js?v=studio0613';
import { suggestedChecks } from './transport-ai.js?v=studio023';
import { align, createSession, thumbnail, MAX_FRAMES } from './engine/framealign.js?v=studio110';
import { schedule, QueueError } from './queue.js?v=stable020';
import { example, demoTones, drawTestCard } from './demo.js?v=studio023';
import { transport, deckSignals, openCamera, paintPreview, counter, playbackFrame, reviewSteps, likelyCopyPairs } from './scopes.js?v=studio1815';
import { mountPreview, prepareActivity, parseAnalysisLength } from './preview.js?v=studio187';
import { mountRatings, mountBlindReview, mountDelivery, savedPreview, reviewColumn, compareReviews, ratingExchange } from './ratings.js?v=studio187';
import { mountConsole, mountGraphViewer, readout, mountTapeFormats, trackBitrates } from './console.js?v=studio1821';
import { mountTapeText } from './tape-text.js?v=studio185';
import { createPacketMeter, readTransportAAC, copiedVideoClock, summaryMaxBytes } from './transport-picture.js?v=studio1815';
import { packTapeSet, unpackTapeSet, originalProgramSource, saveProgram, verifyPrograms, tapeProgram, validRemuxPackets, comparisonKey, loadComparison, saveComparison, clearComparisons, consoleFinishStorage, deliveryPresetStorage, tapeTransaction, saveTapeMedia, loadTapeMedia, attachTapeGraph, loadTapeGraph, verifyTapeFolder, verifyDeliveryFiles, tapeRecipe, tapeVmaf, validTrackMeasurement, validTapeAudio, savedGap, measuredTapeSettings, nativeQueueFiles, queueReviewStorage, ratingKey, ratingStorage } from './result-store.js?v=studio186';
import { mountTransport, parseTransport, mountPacketMonitor, selectTransportVideo, readArrivalReport, validPacketSnapshot, showPacketSnapshot } from './transport.js?v=studio1815';
import { mountVmaf } from './quality.js?v=studio1815';
import { loadFeed, validateFeedURL } from './feed.js?v=studio0611';

const $ = id => document.getElementById(id);
const sides = ['a', 'b'];
$('studio-about').onclick=()=>{
    $('studio-version').textContent=$('player-version').textContent;
    $('studio-view').showModal();
};
$('studio-close').onclick=()=>$('studio-view').close();
$('studio-view').onclose=()=>$('studio-about').focus({preventScroll:true});

// Restore independently of deck startup. A late read must never replace a
// choice already made here, and rapid arrow-key changes save in order.
// A random set of connected tiles, painted once per session. Each row is
// one CSS background. No picture surfaces, image URLs or animation involved.
function blockFinish() {
    const colors=['#e24b62','#f08532','#efc441','#31bd8d','#21bdd5','#407de0','#9964e1','#da5eb2'];
    const pick=items=>items[Math.floor(Math.random()*items.length)];
    const width=32, size=16, cells=Array.from({length:64},()=>Array(width).fill(''));
    return cells.map((row,y)=>{
        for(let x=0;x<width;x++){
            if(row[x]) continue;
            const color=pick(colors.filter(c=>c!==row[x-1] && c!==cells[y-1]?.[x]));
            row[x]=color;
            const piece=[[x,y]];
            while(piece.length<4){
                const next=piece.flatMap(([i,j])=>[[i-1,j],[i+1,j],[i,j+1]])
                    .filter(([i,j])=>cells[j]?.[i]==='');
                if(!next.length) break;
                const [i,j]=pick(next);
                cells[j][i]=color;
                piece.push([i,j]);
            }
        }
        const bands=[];
        for(let start=0,end;start<width;start=end){
            end=start+1;
            while(row[end]===row[start]) end++;
            bands.push(row[start]+' '+start*size+'px '+end*size+'px');
        }
        return 'linear-gradient(90deg,'+bands.join(',')+') 0 '+y*size+'px/'+width*size+'px '+size+'px repeat-x';
    }).join(',');
}
function setupConsoleFinish() {
    const group=$('console-finish'), note=$('finish-status');
    let revision=0, saved=Promise.resolve();
    function apply(value) {
        if(value==='macroblock' && !document.body.style.getPropertyValue('--block-rows'))
            document.body.style.setProperty('--block-rows',blockFinish());
        document.body.dataset.finish=value;
    }
    consoleFinishStorage().then(value=>{
        if (revision || !value) return;
        group.querySelector('input[value="'+value+'"]').checked=true;
        apply(value);
    }).catch(()=>{ /* Storage may be disabled. The controls still work. */ });
    group.onchange=event=>{
        const value=event.target.value, choice=++revision;
        apply(value);
        note.textContent='Saving…';
        saved=saved.then(()=>consoleFinishStorage(value)).then(()=>{
            if (revision===choice) note.textContent='Saved on this device.';
        }).catch(()=>{
            if (revision===choice) note.textContent='Applied for this session. Could not save on this device.';
        });
    };
}
setupConsoleFinish();

// A tap can end before a pressed state has painted, especially on touch screens.
document.addEventListener('click',event=>{
    const key=event.target.closest?.('button:enabled,summary');
    if (!key || !event.isTrusted || !key.animate ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    key.animate([{outline:'2px solid #9cf6de',outlineOffset:'-3px'},
        {outline:'2px solid transparent',outlineOffset:'-3px'}],{duration:360});
},true);
const trustedPreview = location.hash === '#avc-preview' && window.isSecureContext;
$('avc-preview').hidden = !trustedPreview;
$('avc-control').checked = false;
const EQUALITY_BYTES = 256 * 1024 * 1024, URL_MIB = 20;
const OVERVIEW_LIMIT = 16000;
const DECK_PIXELS = 32 * 1024 * 1024;
const fromURL = {a:false, b:false};
const SAMPLE_LIMIT = Math.min(MAX_FRAMES, 240);
const CLIP_SECONDS = 4;
const PREVIEW_PIXELS = 320 * 180;
const READ_LIMIT = 15000;
const DECK_LIMIT = 20000;
const IDLE_LIMIT = 2500;
const SEEK_STEP_US = 100000;
const files = {a:null, b:null};
// Only a confirmed native delivery binds the original to this playback File.
// Retain the readout, not another reference to the original movie.
const av1Deliveries=new WeakMap();
// This key is the exact original accepted onto a deck, never a filename.
const av1Playback=new WeakMap();
const catalystSourcePreviews=new WeakMap();
const playableFile=f=>av1Playback.get(f)?.file??f;
const av1PlaybackNote='AV1 original · Playing an H.264 review decoded from the saved AV1. Save keeps the AV1 file.';
// A picker import can reference its verified original only through the
// current native selection. The page never receives a path or movie bytes.
const pickedAV1Grants=new WeakMap(), staleAV1Picks=new WeakSet();
const pickAgain='The AV1 original changed or is no longer available. Choose the original file on B again.';
function pickedAV1Token(reply,file) {
    const token=reply?.pickedAV1;
    return reply?.selected===true && !reply.transportProgram && file instanceof File &&
        file.name.endsWith(' (AV1 playback).mp4') && typeof token==='string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(token)?token:null;
}
function pickedOriginalB() {
    const pick=pickedAV1Grants.get(selected.b);
    return pick && pick.file===localFiles.b && pick.file===files.b?pick.token:null;
}
const deckFormat=mountTapeFormats(av1Deliveries,side=>{
    reportInput(side);
    if (side==='a' && desktop && $('encoder-view').open) deliveryEditor?.sync();
},bindStreamDownload);
// Only the original in-memory File identities qualify for demo defaults.
// A user's own clip, even with the same filename, is always an ordinary input.
const reelFiles = new WeakMap();
function reelKind() {
    const b=reelFiles.get(localFiles.b);
    return b && reels[b]?.load && reelFiles.get(localFiles.a)===masterFor(b) ? b : undefined;
}
const packetOnly = {a:false, b:false};
// A saved disk file may have metadata but no browser File or video decoder.
let savedB=null, savedReviewPlayer=null;
// The native session owns the actual files. Keep only their display facts
// and one-use identifiers here, even after a saved picture opens for playback.
let savedTakes=[], currentTake=null, savedTakeNumber=0;
// The Mac picker can verify an original even when WebKit cannot display it.
// A checked AV1 or single-program TS grant can replace the picker for VMAF.
// Neither belongs in playback, recording, previews or tape persistence.
let scoreOnlyB=null;
let savedPictureCheck=null;
// The saved delivery occupies B even when WebKit has no playable File.
const deckOccupied=side=>!!files[side] || !!packetOnly[side] || (side==='b' && !!savedB);
// Only a fresh ENC open picks a default. Occupancy, not codec support,
// decides the deck. Leave an unsupported source in place for inspection.
const encoderDefault=key=>deckOccupied('a')?'a':deckOccupied('b')?'b':key.dataset.enc;
function encoderTake(side) {
    const file=localFiles[side];
    if (!file || fromURL[side]) return deckOccupied(side)?'Choose a local video':'Choose source video';
    const item=tapeSet.find(tapeSet.forSide(side));
    const slot=side==='b' && variants.length>1 && variants[activeVariant]?.file===file ?
        'B'+(activeVariant+1)+' of '+variants.length :
        side==='b' && currentTake && currentTake.info===savedB ? 'B'+currentTake.number : '';
    const take=item?(item.role==='encode'?'Encode ':'Source ')+item.id:'';
    return [slot,take,file.name].filter(Boolean).join(' · ');
}
let task = null, result = null, movie = null;
const panel = $('image').getContext('2d', {alpha:false});
const display = (id, text) => { const node=$(id); if (node.textContent!==String(text)) node.textContent=text; };
const show = (id, visible) => { const node=$(id); if (node.hidden===visible) node.hidden=!visible; };
// The lamps indicate the current operation. Only capture with a known
// duration has a percentage, and then only for the deck being read.
function compareLamps(phase, fraction) {
    const lights = $('compare-lamps');
    if (!phase) {
        lights.setAttribute('aria-hidden','true');
        lights.removeAttribute('title');
    } else {
        lights.removeAttribute('aria-hidden');
        lights.setAttribute('aria-label',phase);
        lights.title = phase;
    }
    if (phase && Number.isFinite(fraction)) {
        const percentage = Math.floor(Math.max(0, Math.min(1, fraction)) * 100);
        lights.setAttribute('aria-valuenow',percentage);
        lights.style.setProperty('--fill',percentage+'%');
    } else {
        lights.removeAttribute('aria-valuenow');
        lights.style.removeProperty('--fill');
    }
}
function status(text, problem = false) {
    display('status', text);
    $('status').classList.toggle('problem', problem);
}
// No URL is used unless the visitor activates that deck's Load button.
// The feed worker receives only the address, never a local File or result.
const feedState={};
// Direct deck loads own one pending preview. A second pick supersedes it.
// Restores, saved results and demo reels have their own explicit workflows.
let previewTimer, previewDeferred=false, interruptedPreview=null;
// A tab can disappear during the debounce or before a decoder is ready.
// Retry only that exact local selection. A file name is not a deck identity.
function localPreviewAllowed() {
    return !unloadingPlayer && $('auto-preview').checked && !hasLiveInput() &&
        sides.some(k=>files[k]) && sides.every(k=>!fromURL[k] && !recordings[k]?.loading &&
            !(packetOnly[k] && !files[k]) && !(recordings[k]?.options?.length && !recordings[k].video));
}
function previewIdentity() {
    // The reader may relabel a Blob with its detected MIME type. Track
    // the original file and selected program instead of that working copy.
    const ids={...deckId}, media={...localFiles}, tracks=sides.map(k=>recordings[k]?.video);
    const state=()=>JSON.stringify([$('span-seconds').value,...sides.map(k=>[
        $('start-'+k).value, $('ts-video-'+k).value, scanMode(k)])]);
    const input=state();
    return ()=>localPreviewAllowed() && state()===input &&
        sides.every((k,i)=>deckId[k]===ids[k] && localFiles[k]===media[k] &&
            recordings[k]?.video===tracks[i]);
}
function resumeInterruptedPreview() {
    if (document.hidden || !interruptedPreview || task || document.querySelector('dialog[open]')) return;
    const current=interruptedPreview;
    interruptedPreview=null;
    if (!current() || result || !updateLength()) return;
    if (movie) analyzeWhilePlaying(movie);
    else previewAfterEdit();
}
function cancelPreviewStart() {
    interruptedPreview=null;
    if (previewTimer===undefined && !previewDeferred) return;
    previewDeferred=false;
    clearTimeout(previewTimer);
    previewTimer=undefined;
    resumeSummaryAfterPreview();
    status('Ready to play.');
}
function previewOnLoad() {
    cancelPreviewStart();
    if (!$('auto-preview').checked || hasLiveInput() ||
        sides.some(k=>packetOnly[k] && !files[k]) || (!files.a && !files.b)) return;
    // A picker or settings sheet may still be open when a local clip arrives.
    // A replacement, Play or an explicit opt-out cancels the deferred job.
    if (document.querySelector('dialog[open]')) { previewDeferred=true; return; }
    const solo=!files.a || !files.b;
    previewTimer=setTimeout(()=>{
        previewTimer=undefined;
        resumeSummaryAfterPreview();
        if (task || result || movie || !$('auto-preview').checked) return;
        if (document.querySelector('dialog[open]')) { previewDeferred=true; return; }
        if (!desktop && document.hidden && (solo || !programFilePair())) {
            if (localPreviewAllowed()) {
                interruptedPreview=previewIdentity();
                status('Analysis will start when you return to this tab.');
            }
            // A mixed pair may require visible playback for its preview.
            // The full-file scorer has an independent decoder.
            if (!solo) queueScannedPair();
            return;
        }
        void run(false,solo,null,true);
    },solo ? 900 : 550);
    status(solo?'Analysis starts automatically. Add another clip to compare.':
        'Analyzing both decks automatically. Choose Play to watch both.');
}
// Native close events do not bubble. Let the sheet finish its own cleanup first.
document.addEventListener('close',event=>{
    if (interruptedPreview) queueMicrotask(resumeInterruptedPreview);
    if (event.target instanceof HTMLDialogElement && previewDeferred) queueMicrotask(()=>{
        if (previewDeferred && !document.querySelector('dialog[open]')) previewOnLoad();
    });
},true);
function previewAfterEdit(){
    if (task || movie || result || !$('auto-preview').checked || !updateLength()) return;
    if (sides.some(s=>files[s] && !fromURL[s] && (!$('start-'+s).validity.valid ||
        !Number.isFinite($('start-'+s).valueAsNumber)))) return;
    previewOnLoad();
}
// The queue and native decoder must release the old job before the next
// selection takes over. Preserve both picks if A and B arrive during cleanup.
function interruptPreview(action) {
    cancelPreviewStart();
    if (!task?.automatic) return false;
    (task.next ??= []).push(action);
    task.controller.abort();
    return true;
}
// Associate segment validation with the specific Blob, never a name or a deck.
const hlsSegments = new WeakSet(), directClips = new WeakSet();
const hasLiveInput=()=>sides.some(side=>hlsSegments.has(files[side]));
// A direct download stays a URL preview until the operator confirms a local copy.
// This never grants filesystem access or turns an HLS segment into a master.
const scoreFile=side=>{
    if (fromURL[side]) return !desktop && !hlsSegments.has(files[side]) ? files[side] : null;
    return desktop && side==='b' && savedB ? scoreOnlyB : localFiles[side];
};
const savedScorePair=()=>!!(desktop && localFiles.a && savedB && scoreOnlyB===savedB &&
    currentTake?.info===savedB && !fromURL.a && !fromURL.b && !hasLiveInput());
function scoreSavedPair(info) {
    if (savedB!==info || !savedScorePair() || task || !$('auto-preview').checked ||
        !queueVmaf.checked || queueVmaf.disabled || document.querySelector('dialog[open]')) return;
    void vmaf.runAfterCompare();
}
const canScore=()=>!hasLiveInput() && !(desktop && sides.some(side=>fromURL[side]));
for (const side of sides) {
    const box = document.createElement('details'), toggle = document.createElement('summary');
    const controls=document.createElement('div'), input=document.createElement('input'), button=document.createElement('button');
    const info=document.createElement('button'), help=document.createElement('dialog'), done=document.createElement('button');
    const label='Load a URL on deck '+side.toUpperCase();
    toggle.dataset.side=side.toUpperCase();
    toggle.title=label;
    toggle.setAttribute('aria-label',label);
    const ns='http://www.w3.org/2000/svg';
    const link=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path');
    link.setAttribute('aria-hidden','true');link.setAttribute('viewBox','0 0 20 20');
    path.setAttribute('d','M9 5l2-2a4.25 4.25 0 0 1 6 6l-3 3M11 15l-2 2a4.25 4.25 0 0 1-6-6l3-3M6 14l8-8');
    const caption=document.createElement('span');
    caption.textContent='URL';link.append(path);toggle.append(link,caption);
    input.type='url';input.id='url-'+side;input.placeholder='https://…';input.autocomplete='off';input.spellcheck=false;
    input.maxLength=4096;
    input.setAttribute('aria-label','Public video URL for '+side.toUpperCase());
    button.type='button';button.id='load-'+side;button.textContent='Load';
    button.title='Load directly from the link’s host';
    button.setAttribute('aria-label',label+' directly from its host');
    info.type='button';info.className='url-info';info.textContent='i';
    info.title='Supported links and privacy';info.setAttribute('aria-label',info.title);
    info.setAttribute('aria-haspopup','dialog');
    help.className='url-help';help.setAttribute('aria-label',info.title);
    const heading=document.createElement('strong'), intro=document.createElement('p'), limits=document.createElement('p');
    heading.textContent='Open a public link';
    intro.textContent='Load contacts the host directly. Use HTTPS for an MP4, WebM or HLS playlist.';
    limits.textContent='The host must allow browser access (CORS). Links with sign-ins, redirects, encrypted media or multiple hosts won’t work.';
    help.append(heading,intro,limits);
    done.type='button';done.className='key';done.textContent='Close';
    help.append(done);document.body.append(help);
    info.addEventListener('click',()=>help.showModal());
    done.addEventListener('click',()=>help.close());
    controls.append(input,button,info);box.append(toggle,controls);$('feed-'+side).append(box);
    feedState[side]={input,button,box};
    input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();button.click()}});
    box.addEventListener('keydown',e=>{
        if(e.key==='Escape' && box.open){e.preventDefault();box.open=false;toggle.focus()}
    });
    box.addEventListener('toggle',()=>{
        const action=box.open?'Close URL input on deck '+side.toUpperCase():label;
        toggle.title=action;toggle.setAttribute('aria-label',action);
        if(!box.open)input.value='';
        else {
            const other=feedState[side==='a'?'b':'a'];
            if(other)other.box.open=false;
            cancelPreviewStart();
            input.focus({preventScroll:true});
        }
    });
    button.addEventListener('click',async()=>{
        if(task)return;
        try {validateFeedURL(input.value)}
        catch(e){status(e.message,true);return}
        player.stop();
        const controller=new AbortController();
        task={controller,feed:side};
        const address=input.value;
        const request=loadFeed(address,{signal:controller.signal,discover:true});
        input.value='';sync();
        status('Loading source '+side.toUpperCase()+' directly from its host…');
        let data;
        try {data=await request}
        catch(e) {status(controller.signal.aborted?'URL load cancelled.':e.message,true)}
        finally{task=null;sync()}
        if(!controller.signal.aborted&&data){
            box.open=false;
            if (data.kind==='master') return pickHlsPair(address,data.variants);
            if (data.kind === 'hls' && Number.isFinite(data.duration) &&
                data.duration >= 1 && data.duration <= CLIP_SECONDS) hlsSegments.add(data.file);
            if (data.kind==='direct') directClips.add(data.file);
            select(side,[data.file],{remote:true,automatic:true});
            if(data.kind==='hls')status('Loaded one HLS segment in deck '+side.toUpperCase()+'. Compare only overlapping excerpts.');
        }
    });
    $('eject-'+side).addEventListener('click',()=>{
        if(task)return;
        // The generated test card has samples and tones but no File objects.
        const card=result?.tones && result;
        if (side === 'b') clearVariants();
        choose(side,null);reset('Deck '+side.toUpperCase()+' empty','Choose another sample to compare.');
        if (card) {
            const sequences=card.sequences.map((seq,i)=>sides[i]===side?[]:seq);
            if (sequences.some(seq=>seq.length)) {
                result={...summarize(sequences,[]),starts:card.starts,reason:'Test card',
                    tones:card.tones.map((tone,i)=>sides[i]===side?null:tone)};
                present(true);
            }
        }
        sync();status('Deck '+side.toUpperCase()+' ejected.');
    });
}
function pickHlsPair(address,options) {
    const dialog=$('hls-picker'), run=$('hls-load'), note=$('hls-state');
    const picks=sides.map(s=>$('hls-'+s));
    const sorted=options.slice().sort((a,b)=>b.bandwidth-a.bandwidth);
    let job;
    function update() {
        const same=picks[0].value===picks[1].value;
        run.disabled=same||!!job;
        for (const select of picks) select.disabled=!!job;
        note.textContent=job?'Checking the video clocks and loading both samples…':same?
            'Choose a different rendition for B.':'This replaces both decks with short, overlapping samples. Offline checks stay off.';
    }
    for (const [i,pick] of picks.entries()) {
        pick.replaceChildren(...sorted.map(v=>new Option(v.label,String(v.id))));
        pick.selectedIndex=i;
        pick.onchange=update;
    }
    run.onclick=async()=>{
        if (task || job || run.disabled) return;
        job=new AbortController();
        const variants=picks.map(p=>Number(p.value));
        const {signal}=job;
        update();
        try {
            const pair=await loadFeed(address,{signal,variants});
            if (signal.aborted || !dialog.open) return;
            if (task || pair.kind!=='pair') throw Error('Wait for the other job to finish and retry.');
            dialog.close();
            for (const side of sides) {
                const video=pair[side].file;
                hlsSegments.add(video);
                select(side,[video],{remote:true});
                const label=options[variants[side==='a'?0:1]].label;
                display('name-'+side,label);
                $('name-'+side).title=label;
            }
            status('HLS · A is your reference. Choose Compare clips for these two samples.');
        } catch (error) {
            if (!signal.aborted) {
                job=null;
                update();
                note.textContent=error.message;
            }
        }
    };
    dialog.onclose=()=>{
        job?.abort();
        run.onclick=null;
        for (const select of picks) select.onchange=null;
        dialog.onclose=null;
    };
    $('hls-close').onclick=()=>dialog.close();
    status('HLS master · '+options.length+' renditions found.');
    update();
    dialog.showModal();
}
for (const id of ['eject-a','eject-b','clear','watch','play-a','play-b','inspect-a','inspect-b','inspect-both',
    'load-a','load-b','tuner-a','tuner-b','take-a','take-b','compare-programs',
    'saved-results','ts-quality','vmaf-inspect','show-tapes','show-signals']) {
    const key=$(id);
    key.addEventListener('click',event=>{
        // Checking the progress of a queued score must not cancel the
        // picture comparison that the score is waiting for.
        if ((id==='ts-quality' || id==='vmaf-inspect') && (task?.comparing || previewTimer!==undefined) &&
            (includeScore || queueVmaf.checked) && !queueVmaf.disabled) return;
        // Play and Pause still belong to the monitor while a separate muted
        // reader works. A change of target follows the normal interruption path.
        if (movie && task?.monitor===movie && (id==='watch' || id==='play-'+playbackTarget())) return;
        if (interruptPreview(()=>key.click())) event.stopImmediatePropagation();
    },true);
}
$('auto-preview').onchange=()=>{
    cancelPreviewStart();
    if (!$('auto-preview').checked && task?.automatic) task.controller.abort();
    sync();
};
const ratings=mountRatings($('ratings'),saveRows);
const signals=mountPreview($('preview-panel'), saveSignals, saveRows);
// The review cursor is separate from the accepted pair map used by scores,
// exports, ratings, saved evidence and the analyzer graphs.
let review=null, gapStep=null, hiddenGap=null;
const levels=deckSignals();
const player=transport({levels,getResult:()=>result,files,seek:reviewVisit,wipe,selectDeck,getReview:()=>review,playbackChanged,
    transportProgram:side=>recordings[side]?.video===files[side] ? recordings[side]?.selection : null,
    previewAudio:(side,info)=>info?.catalystSource ? catalystSourcePreviews.get(files[side])?.audio : undefined,
    monitorTrack:side=>recordings[side]?.monitorTrack, monitorHelp});
const blind=mountBlindReview({$,identify,stop:()=>player.stop()});
const delivery=mountDelivery({$,stop:()=>player.stop(),metadata:async(file,signal)=>{
    const {renditionMetadata}=await import('./quick-encode.js?v=studio1815');
    return renditionMetadata(file,signal);
}});
// Always navigate on the clock of the deck that owns the measurement.
// A missing preview partner is a real review step, never a nearby scored pair.
function seekTime(side,timeUs) {
    const seq=result?.sequences[side];
    if(!seq?.length || !Number.isFinite(timeUs) ||
        timeUs<seq[0].timeUs-1 || timeUs>seq.at(-1).timeUs+1)return false;
    let lo=0,hi=seq.length-1;
    while(lo<hi){
        const mid=(lo+hi)>>>1;
        if(seq[mid].timeUs<timeUs)lo=mid+1;
        else hi=mid;
    }
    const index=lo && timeUs-seq[lo-1].timeUs<=seq[lo].timeUs-timeUs?lo-1:lo;
    player.stop();
    if(!result.pairs.length){
        if(result.side!==side)selectDeck(side);
        visitSolo(index);
    }else{
        const field=side?'candidate':'reference';
        const pair=result.pairs.findIndex(p=>p[field]===index);
        if(pair>=0)visit(pair);
        else{
            if(!review)setReview(true);
            reviewVisit(review.lookup[side][index],side);
            if(gapStep && (player.view()===sides[1-side] || player.view()==='delta'))
                player.changeMode(sides[side]);
        }
    }
    return true;
}
// The monitor owns one copy of each reading. Switching panes never reloads a
// file, changes its decoder program or moves either playback cursor.
function mountTransportTabs() {
    const meter=$('ts-meter'), strip=$('ts-tabs');
    const tabs=Array.from(strip.querySelectorAll('[role=tab]'));
    const panels=tabs.map(t=>$(t.getAttribute('aria-controls')));
    function select(tab) {
        const index=tabs.indexOf(tab);
        if (index<0) return;
        tabs.forEach((item,i)=>{
            item.tabIndex=i===index?0:-1;
            item.setAttribute('aria-selected',String(i===index));
            panels[i].hidden=i!==index;
        });
        meter.dataset.pane=tab.id.slice('ts-tab-'.length);
        if (tab.id==='ts-tab-captions') $('tape-text').open=true;
        if (tab.id==='ts-tab-iat') $('ts-arrivals').open=true;
        $('bay-ts').scrollTop=0;
    }
    tabs.forEach((tab,i)=>{
        tab.addEventListener('click',()=>select(tab));
        tab.addEventListener('keydown',ev=>{
            const n=tabs.length;
            const to={ArrowRight:(i+1)%n,ArrowLeft:(i+n-1)%n,Home:0,End:n-1}[ev.key];
            if (!Number.isInteger(to)) return;
            ev.preventDefault();
            ev.stopPropagation();
            select(tabs[to]);
            tabs[to].focus({preventScroll:true});
        });
    });
    for (const button of meter.querySelectorAll('[data-go-scan]')) {
        button.onclick=()=>{select(tabs[0]);$('ts-pick-a').focus();};
    }
    function reveal(hash) {
        const target=$(hash.slice(1));
        if (!target) return;
        if (tabs.includes(target)) return select(target);
        const i=panels.findIndex(p=>p.contains(target));
        if (i>=0) select(tabs[i]);
        else if (target===$('ts-program') || target===$('ts-readings')) select(tabs[0]);
    }
    window.addEventListener('hashchange',()=>reveal(location.hash));
    document.addEventListener('click',e=>{
        const link=e.target.closest('a[href^="#"]');
        if (link) reveal(link.hash);
    },true);
    window.addEventListener('studio-arrival',()=>select($('ts-tab-iat')));
    select(tabs[0]);
    reveal(location.hash);
}
mountTransportTabs();

const desk = mountConsole({seekTime, reviewRate, files, av1Deliveries, deckFormat, saveRows, stop: () => player.stop(),
    seekStream:(side,us)=>{
        if (task) return;
        if (!movie) return seekTime(side,us);
        movie.seekDeck(sides[side],us);
    },
    transportProgram:side=>recordings[side]?.selection,
    ratesChanged:text=>reportLine('report-rates',text,'streams'),
    audioChanged:automatic=>{
        player.refreshLevels();
        if (!automatic && result) reportLine('report-sound',measuredAudio(result),'audio');
        else refreshGuide();
    },
    inspectGap: (side,sample) => {
        if(!result?.pairs.length)return;
        player.stop();
        if(!review) setReview(true);
        reviewVisit(review.lookup[side][sample],side);
        if(gapStep && (player.view()===sides[1-side] || player.view()==='delta'))
            player.changeMode(sides[side]);
    },
    seek: i => { player.stop(); visit(i); }});
$('print').addEventListener('click',()=>{
    const folded=['gap-info','activity-info'].map($).filter(node=>node && !node.hidden && !node.open);
    for(const section of folded)section.open=true;
    window.addEventListener('afterprint',()=>{
        for(const section of folded)section.open=false;
    },{once:true});
    window.print();
});

// Fold only after successful local playback or pairing. Keep start controls
// open for errors and independent inspection, including unrelated footage.
const setup = $('deck-setup');
function showSetup(open) {
    setup.setAttribute('aria-expanded', String(open));
    display('deck-setup', open ? 'Hide setup' : 'Edit decks');
}
setup.addEventListener('click', () => showSetup(setup.getAttribute('aria-expanded') !== 'true'));

// Use only the presentation fields already read for Stream info. Never put
// filenames, URLs or source identifiers in the printable report.
function reportInput(side) {
    const row=$('report-input-'+side), facts=deckFormat.report(side);
    row.parentElement.hidden=!facts.length;
    const text=facts.join(' · ');
    if (row.textContent!==text) row.textContent=text;
    $('report-inputs').hidden=!$('report-inputs').querySelector('dl > div:not([hidden])');
}

// Keep the receipt and monitor tied to the same controls that run the analysis.
// A packet scan does not imply that the deck has a decodable picture.
function updateGuide(opening, available) {
    const waiting=sides.filter(side=>packetOnly[side] && !files[side] &&
        !desktop && recordings[side]?.options?.length && !recordings[side].loading);
    for (const side of sides) {
        const index=sides.indexOf(side);
        const m=result?.metadata?.[index];
        const same=files[side] && !task && m?.bytes===files[side].size;
        // Playback can substitute an anonymous, MIME-corrected Blob. Keep
        // metadata and the AV1 delivery identity on the original selection.
        const source=files[side] && !(files[side] instanceof File) && localFiles[side]?.size===files[side].size ?
            localFiles[side] : files[side];
        deckFormat(side,source,recordings[side],recordings[side]?meter.format(side,recordings[side].selection):null,
            same?m:null,same?result.sequences[index]:null);
        reportInput(side);
        const video=recordings[side]?.video;
        const ready=$('ready-'+side);
        ready.textContent=files[side] ? (video ? $('name-'+side).title : fromURL[side]?'URL loaded':'File loaded') :
            waiting.includes(side)?'Choose a program':recordings[side]?.loading?'Opening video…':
            packetOnly[side]?(muxReadings[side]?.pending?'Scanning…':'Packets only'):
            side==='a'?'Add reference':'Add encode';
        ready.dataset.state=files[side]?'loaded':waiting.includes(side)?'choose':'empty';
        if(side==='b' && savedB) {
            ready.textContent='Saved file · Stats';
            ready.dataset.state='loaded';
        }
        $('ts-select-'+side).classList.toggle('needs-video',waiting.includes(side));
    }
    const track=$('choose-track'), action=$('report-action');
    const selection=waiting[0];
    track.hidden=!selection || !!task || !!result || !!movie || opening;
    track.onclick=null;
    if (!track.hidden) {
        track.textContent='Choose video '+selection.toUpperCase();
        track.onclick=()=>{
            showSetup(true);
            const field=$('ts-video-'+selection);
            field.focus({preventScroll:true});
            field.scrollIntoView({block:'center'});
        };
    }
    let guide, control;
    if (task?.automatic) guide='Analyzing the loaded clips. Play, replace a clip or choose Stop at any time.';
    else if (task?.analysis) guide='Analyzing. Choose ENC to stop analysis and open the encoder, or wait for the report.';
    else if (task || opening) guide='Analysis controls return when the current step finishes.';
    else if (!track.hidden) {
        guide='Choose a video on '+(waiting.length===2?'each deck':'deck '+selection.toUpperCase())+
            '. Packet graphs still cover the original recording.';
        control=track;
    } else if (savedB) {
        guide=scoreOnlyB ? 'B is saved on disk. Try VMAF with the original or choose Show still.' :
            'B is saved on disk. View its statistics or choose Show still. Open picture to try playback.';
        control=$('saved-b-stats');
    } else if (available.length===2) {
        guide=encodePair ? 'B'+(activeVariant+1)+' selected. Choose Compare clips to refresh its preview. Save both copies in TapeDeck.' :
            'Compare clips checks both clips together. For unrelated footage, choose Inspect separately in Report.';
        control=$('compare');
    } else if (available.length===1) {
        guide='Analyze this clip or add '+(available[0]==='a'?'an encode in B':'a reference in A')+' to compare.';
        control=$('inspect');
    } else if (packetOnly.a || packetOnly.b) {
        guide=desktop?'Scan shows packets only. Use Choose file on the deck for playback.':'Open MPEG-TS to check the packet scan and video programs.';
        control=$('tab-ts');
    } else {
        guide='Load an original in A and a copy in B. Each new selection replaces the current report.';
        control=$('a');
    }
    const automatic=$('auto-preview').checked && !hasLiveInput();
    if (automatic && (control===$('compare') || control===$('inspect')))
        guide=available.length===2 ? 'The report uses A as the reference and B as the copy.' :
            'One recording is loaded. Add another to compare.';
    display('report-guide',guide);
    action.hidden=!control || control.disabled || !!result || !!movie ||
        (automatic && (control===$('compare') || control===$('inspect')));
    if (control && control===$('saved-b-stats')) {
        action.textContent='View B statistics';
        action.onclick=action.hidden?null:()=>{
            showSetup(true);
            control.focus({preventScroll:true});
            control.scrollIntoView({block:'center'});
        };
        guideIdle();
        return;
    }
    action.textContent=control===track && !track.hidden?track.textContent:
        control===$('a')?'Choose reference':control===$('tab-ts')?'View MPEG-TS':control?.textContent.trim() || '';
    action.onclick=action.hidden?null:()=>control.click();
    guideIdle();
}
function guideIdle() {
    const prompt=$('gi-idle-action'), action=$('report-action');
    const pending=sides.some(s=>muxReadings[s]?.pending);
    const rescan=!task && !pending && sides.find(s=>recordings[s] && !muxReadings[s]?.packets);
    const model=$('gi-model').value!=='standard';
    $('gi-idle-models').textContent=model?'Change model':'Set up a model';
    $('gi-idle-help').textContent=pending?'Reading packets. Ask about programs, PIDs and errors when the scan finishes.':
        rescan?'Scan the original transport stream to ask about programs, PIDs and errors. No video comparison is needed.':
        $('report-guide').textContent+' Questions use the measurements from this session.';
    prompt.hidden=pending || (!rescan && action.hidden);
    prompt.textContent=rescan?'Scan MPEG-TS '+rescan.toUpperCase():action.textContent;
    prompt.onclick=prompt.hidden?null:()=>rescan?runMeter(rescan):action.click();
}
let syncPrivateMPEG2Save;
function sync() {
    if (task) refreshMacAnswer?.();
    const locked=!!task && !task.automatic;
    const opening=sides.some(side=>recordings[side]?.loading || (!desktop && packetOnly[side] && muxReadings[side]?.pending));
    $('options-open').disabled=locked;
    const live=hasLiveInput();
    recordingOptions(live);
    $('options-open').title=live?'Appearance and analyzers · Offline passes unavailable for HLS samples':'Appearance and analyzers · Choose a console finish or recording checks';
    // ENC can offer to stop a manual analysis. Other jobs retain their locks.
    for (const key of document.querySelectorAll('.deck-encode')) {
        const side=encoderDefault(key);
        const unavailable=deckOccupied(side) && (!localFiles[side] || fromURL[side]);
        const alternate=side==='a' && localFiles.b && !fromURL.b;
        key.disabled=opening || (locked && !task.analysis) || (unavailable && !alternate);
        key.title='Encode from '+side.toUpperCase()+' to B · '+
            (unavailable && side==='b' && savedB ? 'Open the saved picture first' : encoderTake(side))+
            (unavailable && alternate?' or select From B':'');
        key.setAttribute('aria-label','ENC on deck '+key.dataset.enc.toUpperCase()+' · '+key.title);
    }
    $('compare-programs').hidden=desktop || !(recordings.a?.options?.length>1 && recordings.a.video);
    $('compare-programs').disabled=locked || opening;
    $('variant').disabled = locked;
    tapeSet.paint(locked,opening);
    syncPrivateMPEG2Save?.();
    if (desktop) {
        for (const control of $('picture-settings').querySelectorAll('select,input')) control.disabled=!!task;
        show('picture-options',pictureEnabled());
        show('picture-size',$('picture-target').value==='custom');
        display('picture-state',pictureEnabled()?'· On':'· Off');
    }
    $('saved-results').disabled = locked;
    $('ts-open-scte35').disabled = $('ts-open-sei').disabled = !!task;
    $('ts-inspect').disabled = $('ts-open').disabled = !!task;
    $('ts-pick-a').disabled = $('ts-pick-b').disabled = !!task;
    $('vmaf-inspect').disabled = locked;
    for (const side of sides) {
        $(side).disabled = locked;
        $('ts-video-'+side).disabled=locked || !recordings[side]?.options?.length;
        $('ts-listen-'+side).disabled=locked || !recordings[side]?.selection;
        if (desktop) $('scan-'+side).disabled = !!task || !files[side] || fromURL[side] || isTransportPreview(files[side]);
        $('eject-'+side).disabled=locked||!$('pick-'+side).classList.contains('picked');
        feedState[side].input.disabled=feedState[side].button.disabled=locked;
    }
    const available = sides.filter(side => files[side]);
    $('inspect').disabled = !!task || opening || !available.length;
    show('analysis-range', available.some(side => !fromURL[side]));
    for (const field of [...lengthFields,dropKey,$('span-fps')]) field.disabled=!!task;
    updateLength();
    $('avc-control').disabled = !!task;
    const solo=available.length===1;
    playbackKeys(locked || opening);
    show('inspect', !task && solo);
    show('inspect-both',available.length===2 && !task);
    $('inspect-both').disabled=locked || opening || available.length!==2;
    for (const side of sides) {
        show('cue-'+side, !!files[side] && !fromURL[side]);
        $('inspect-'+side).disabled=locked || opening || !files[side];
        $('tuner-'+side).disabled=$('take-'+side).disabled=locked||opening;
        for (const key of ['start-', 'back-', 'ahead-', 'zero-']) $(key+side).disabled = !!task;
    }
    $('compare').disabled = !(files.a && files.b) || !!task || opening;
    $('show-signals').disabled = $('show-tapes').disabled = locked;
    const entries=tapeSet.items().length;
    $('clear').title=entries?'Eject both decks and clear the report and working tape ('+entries+')':'Eject both decks and clear the current report';
    $('clear').disabled = locked || !(entries || savedB || files.a || files.b || packetOnly.a || packetOnly.b || result || !$('ts-selector').hidden || !$('vmaf-readings').hidden);
    // A completed comparison leaves Play as the primary action.
    const compared=!!result?.pairs.length && !task && !opening && available.length===2;
    show('compare', !task && !solo && !compared);
    show('repeat-compare',compared);
    $('repeat-compare').disabled=$('compare').disabled;
    show('stop', !!task && !task.restoring);
    const fold = !!movie || (!!result?.pairs.length && available.length === 2);
    setup.hidden = !fold;
    showSetup(!fold);
    updateGuide(opening,available);
    updatePairSummary();
}
function reset(message, help = '', keepSpeaker = false) {
    cancelPreviewStart();
    extraRun=null;
    viewer.clear();
    tapeText.track(null,null);
    vmaf.resetInline();
    dismissQuality();
    reportLine('report-rates',null);
    reportLine('report-sound',null);
    reportQuality(null);
    ratings.hide();
    completed = null;
    result = null;
    reviewCopy.reset();
    show('share-report',false);
    refreshStats();
    clearGapEvidence();
    show('gi-gap',false);
    review=gapStep=hiddenGap=null;
    show('gap-option',false);
    show('gap-badge',false);
    show('review-timeline',false);
    show('timeline',true);
    trial.clear();
    $('trial-drawer').open=false;
    show('trial-drawer',false);
    refreshGuide(true);
    meter.update(0);
    $('image').setAttribute('aria-label','Swipe between reference on the left and encode on the right');
    $('timeline').setAttribute('aria-label','Matched pair');
    $('timeline').removeAttribute('aria-valuetext');
    for (const side of sides) show('scan-readout-'+side, false);
    show('save-signals',false);
    show('download',true);
    $('download').disabled = true;
    signals.clear();
    desk.clear();
    player.reset(keepSpeaker);
    movie?.dispose();
    movie = null;
    show('image',true);
    show('originals',false);
    $('timeline').min = 1;
    stepLabels('pair');
    show('wipe', false);
    show('empty', true);
    show('results', false);
    $('gaps').replaceChildren();
    $('gap-info').open = false;
    $('sampling-note').textContent = '';
    show('sampling-note', false);
    show('rate-change',false);
    display('rate-change','');
    $('stage').style.width = $('stage').style.height = '';
    $('stage').classList.remove('narrow');
    for (const id of ['count','grid','quality','coverage-a','coverage-b','unpaired-a','unpaired-b','details','gap-label'])
        display(id, '');
    $('image').width = 320;
    $('image').height = 180;
    for (const side of sides) {
        const map = $('strip-' + side);
        map.getContext('2d').clearRect(0, 0, map.width, map.height);
        display('clock-' + side, side.toUpperCase() + '  —');
    }
    for (const id of ['prev', 'next', 'timeline']) $(id).disabled = true;
    $('timeline').max = 1;
    $('timeline').value = 1;
    $('split').value = 50;
    display('placeholder', message);
    display('help', help);
    display('identity', 'VideoBench');
    display('position', 'Pair —');
}
function choose(side, file, remote = false, disk=null, savedMovie=false, restored=null) {
    if (side==='b') {
        savedPictureCheck?.abort();
        savedPictureCheck=null;
        scoreOnlyB=null;
        savedReviewPlayer?.dispose();
        savedReviewPlayer=null;
        savedB=disk;
        $('saved-b-stats')?.remove();
    }
    // A built-in caption report belongs to its exact pair. A manually opened
    // report remains independent of the preview decks as before.
    if (tsReport.summary()?.sample) {
        tsReport.clear();
        showTransportSummary();
    }
    if (side==='a' || remote || batch?.outputs[batchSlot()]!==file) batch=null;
    savedPair=null;
    $('tape-review').hidden=true;
    $('tape-review').replaceChildren();
    // A fresh selection invalidates even a same-name, same-size replacement.
    if (side === 'a') referenceSelection = !remote && file instanceof File ? {file} : null;
    if (desktop && remote) $('picture-on').checked=false;
    selectLocal(side,remote ? null : file,disk,savedMovie,restored);
    forgetVideo(side);
    packetOnly[side]=false;
    recordings[side]=null;
    scoredScan=null;
    meter.reset(side);
    if (desktop && !remote && (isTransportPreview(file) || /\(TS copy \d+ · P\d+(?: · video only)?\)\.mp4$/.test(file?.name || ''))) {
        if (autoTransport(side,file,selected[side])) $('tab-ts').click();
    }
    $('start-'+side).value = '0';
    fromURL[side] = !!file && remote;
    files[side] = file;
    feedState[side].input.value='';feedState[side].box.open=false;
    const name = file ? file.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 128) || 'Local clip'
                      : (side==='a'?'Add original':'Add encode');
    const preview=isTransportPreview(file);
    display('name-' + side, preview?'TS preview · '+name:name);
    $('name-'+side).title=!file?(side==='a'?'Choose or drop original':'Choose or drop encode'):preview?'Temporary H.264 preview. Use the original for quality measurements.':name;
    $('pick-' + side).classList.toggle('picked', !!file);
    $(side).value = '';
}
// Only the seconds box accepts a total duration. Keep timecode components
// separate while editing and use the same parser for capture and TapeDeck.
const lengthFields=[$('span-hh'),$('span-mm'),$('span'),$('span-ff')];
const [lengthHours,lengthMinutes,lengthSeconds,lengthFrames]=lengthFields;
const lengthClock=$('span-clock'), dropKey=$('span-drop');
let lengthError='', lengthChanged=false;
function setDropFrame(on) {
    dropKey.setAttribute('aria-pressed',String(on));
    display('span-drop',on?';':':');
}
function setAnalysisLength(seconds='') {
    lengthHours.value=lengthMinutes.value=lengthFrames.value=$('span-fps').value='';
    lengthSeconds.value=seconds;
    lengthError='';
    lengthChanged=false;
    setDropFrame(false);
}
function updateLength() {
    const fps=$('span-fps'), normalized=$('span-seconds');
    const [hh,mm,ss,ff]=lengthFields.map(field=>field.value);
    const drop=dropKey.getAttribute('aria-pressed')==='true';
    const framed=!!ff || drop, timed=!!(hh || mm || framed);
    const pad=v=>v.padStart(2,'0');
    const [whole,fraction]=ss.split('.');
    const clock=pad(hh)+':'+pad(mm)+':'+pad(whole)+(fraction==null?'':'.'+fraction);
    const text=timed?clock+(framed?(drop?';':':')+pad(ff):''):ss;
    fps.hidden=!framed;
    if (!framed) fps.value='';
    const parsed=parseAnalysisLength(text,fps.value);
    const error=lengthError || (framed && fraction!=null?'Use decimal seconds or frames, one at a time.':
        timed && Number(whole)>59?'Use seconds 00–59 with a clock, or enter total seconds alone.':
        Number(mm)>59?'Use minutes 00–59.':parsed.error);
    const seconds=error?null:parsed.seconds;
    lengthSeconds.setCustomValidity(error || '');
    // Keep the main field's validity for existing form submission checks.
    // Mark the displayed component that needs correction.
    const problem=Number(mm)>59?lengthMinutes:framed && fraction==null && Number(whole)<=59?lengthFrames:lengthSeconds;
    for (const field of lengthFields) field.setAttribute('aria-invalid',String(!!error && field===problem));
    lengthClock.setAttribute('aria-invalid',String(!!error));
    normalized.value=seconds==null?'':String(seconds);
    const editing=lengthClock.contains(document.activeElement);
    lengthSeconds.placeholder=editing || timed?'SS':'To end';
    $('full').disabled=!!task || !(text || error);
    display('span-hint',error || (timed?(drop?'Drop-frame · ':'')+seconds+' s':
        'Enter seconds alone or fill the clock. Tap the key before FF for drop-frame.'));
    show('span-info',!!error || editing || timed);
    return !error;
}
function lengthEdited() {
    if (task) return;
    lengthChanged=true;
    cancelPreviewStart();
    invalidateComparisons();
    if (result || trial.saved) reset('Analysis range changed', 'The next report will use these settings.');
    sync();
}
function readLengthField(field,raw=field.value.trim().replace(',','.')) {
    // Paste a complete clock into any part, including when the keyboard
    // cannot enter punctuation. Never silently strip a sign or letters.
    const clock=/^(\d{2,}):(\d{2}):(\d{2})(?:([:;])(\d{2})|(\.\d{1,3}0*))?$/.exec(raw);
    if (clock) {
        const [,hh,mm,ss,sep,ff,decimal]=clock;
        lengthHours.value=hh;
        lengthMinutes.value=mm;
        lengthSeconds.value=ss+(decimal || '');
        lengthFrames.value=ff || '';
        setDropFrame(sep===';');
        return '';
    }
    const allowed=field===lengthSeconds?/^\d*(?:\.\d{0,3}0*)?$/:field===lengthHours?/^\d*$/:/^\d{0,2}$/;
    if (!allowed.test(raw)) {
        field.value=field.dataset.previous || '';
        return 'Use seconds with up to three decimals or paste HH:MM:SS, HH:MM:SS:FF or HH:MM:SS;FF.';
    }
    field.value=raw;
    return '';
}
lengthClock.addEventListener('input',event=>{
    lengthError=readLengthField(event.target);
    lengthEdited();
});
lengthClock.addEventListener('paste',event=>{
    const raw=event.clipboardData?.getData('text/plain').trim();
    if (!raw || !/[:;]/.test(raw) || !lengthFields.includes(event.target)) return;
    event.preventDefault();
    event.target.dataset.previous=event.target.value;
    lengthError=readLengthField(event.target,raw);
    lengthEdited();
});
lengthClock.addEventListener('beforeinput',event=>{
    const field=event.target;
    field.dataset.previous=field.value;
    if (event.inputType==='insertText' && event.data?.length===1 &&
        !(field===lengthSeconds?/^[\d.,]$/:/^\d$/).test(event.data)) event.preventDefault();
});
lengthClock.addEventListener('keydown',event=>{
    const i=lengthFields.indexOf(event.target);
    if (i<0 || event.ctrlKey || event.altKey || event.metaKey) return;
    const field=lengthFields[i];
    let next;
    if (event.key==='Enter') {
        event.preventDefault();
        field.blur();
        return;
    }
    if (event.key===':' || event.key===';') {
        event.preventDefault();
        if (i===3) return;
        if (i===2 && event.key===':' && !lengthHours.value && !lengthMinutes.value && /^\d{1,2}$/.test(field.value)) {
            lengthHours.value=field.value;
            field.value='';
            next=lengthMinutes;
        } else {
            if (i===2) setDropFrame(event.key===';');
            next=lengthFields[i+1];
        }
        lengthEdited();
    } else if ((event.key==='ArrowLeft' && !field.selectionEnd) || (event.key==='Backspace' && !field.value)) next=lengthFields[i-1];
    else if (event.key==='ArrowRight' && field.selectionStart===field.value.length) next=lengthFields[i+1];
    if (next) { event.preventDefault(); next.focus(); next.select(); }
});
dropKey.addEventListener('click',()=>{
    setDropFrame(dropKey.getAttribute('aria-pressed')!=='true');
    lengthEdited();
    lengthFrames.focus();
});
$('span-fps').addEventListener('change',()=>{
    lengthEdited();
    lengthChanged=false;
    previewAfterEdit();
});
lengthClock.addEventListener('focusin',updateLength);
lengthClock.addEventListener('focusout',event=>{
    const field=event.target;
    if (lengthFields.includes(field) && /^\d$/.test(field.value) &&
        (field!==lengthSeconds || lengthHours.value || lengthMinutes.value || lengthFrames.value))
        field.value='0'+field.value;
    if (lengthClock.contains(event.relatedTarget)) return;
    updateLength();
    if (lengthChanged && event.relatedTarget!==$('full')) {
        lengthChanged=false;
        previewAfterEdit();
    }
});
$('avc-control').addEventListener('change', () => {
    if (task) return;
    cancelPreviewStart();
    invalidateComparisons();
    if (result || trial.saved) reset('Decoder changed', 'The next report will use these settings.');
    sync();
    previewAfterEdit();
});
$('full').addEventListener('click', () => {
    setAnalysisLength();
    lengthEdited();
    lengthChanged=false;
    status('Analysis will run from each start to the end.');
    previewAfterEdit();
});
function clear() {
    tapeSet.restore(null);
    tsReport.clear();
    showTransportSummary();
    clearVariants();
    ratings.clear();
    setAnalysisLength();
    for (const side of sides) choose(side, null);
    reset('Ready for a clip', 'Choose a file or open Test Tapes to try a sample.');
    sync();
    status('Load one clip to analyze it or both to compare.');
}
// One completed local comparison per B slot. A new selection always gets a
// fresh identity, even for files with equal names, sizes and modification dates.
let variants = [], activeVariant = -1, selectionId = 0, quickBRecall = null;
// Only a completed local run may supply the settings for both B slots.
// Switching B keeps them. Replacing either input invalidates the whole run.
let encodePair = null;
function rememberEncodePair(pair,timings) {
    encodePair=pair;
    timings.forEach((ms,i)=>{variants[i].elapsedMs=ms;});
}
const deckId = {a:0,b:0};
let retainedSchedule=null;
// A take can outlive its current deck selection. Keep the encoder receipt
// only for the two original in-memory tape entries, never a name or slot.
const tapeSchedules=new WeakMap();
function scheduleForTakes(save=null) {
    if (desktop || !localFiles.a || !localFiles.b) return null;
    const source=tapeSet.find({file:localFiles.a});
    const r=recordings.b;
    if (r && (r.file!==localFiles.b || r.video!==r.file || r.selection?.program!==101 || r.selection.pid!==256)) return null;
    const take=tapeSet.find(r ? r.selection : {file:localFiles.b});
    if (!source || !take || take.role!=='encode' || take.parent!==source.id) return null;
    let outputs=tapeSchedules.get(source);
    if (save) {
        if (!outputs) tapeSchedules.set(source,outputs=new WeakMap());
        outputs.set(take,save);
    }
    const order=outputs?.get(take);
    if (!order || order.file!==localFiles.a || order.output!==localFiles.b) return null;
    // Every new selection gets its own generation, including a return to B.
    return Object.freeze({...order,a:deckId.a,b:deckId.b});
}
function activeSchedule() {
    const receipt=retainedSchedule;
    if (!receipt || desktop || receipt.a!==deckId.a || receipt.b!==deckId.b ||
        receipt.file!==localFiles.a || receipt.output!==localFiles.b ||
        fromURL.a || fromURL.b || hasLiveInput() ||
        sides.some(side=>Number($('start-'+side).value)!==0) || $('span-seconds').value) return null;
    return receipt;
}
function bindSchedule(order,input,destination,sourceId) {
    if (order && input==='a' && destination==='b' && deckId.a===sourceId &&
        order.file===localFiles.a && order.output===localFiles.b && !desktop)
        retainedSchedule=scheduleForTakes(order);
}
// Direct local rate conversions carry an encoder-issued receipt for this
// exact A and B. Only full file-decoder clocks can corroborate that receipt.
// Do not infer a map from frame rates, filenames, or playback callbacks.
function previewEncodeOrder(order,sequences,metadata) {
    if (!order || order!==activeSchedule() || order.file!==localFiles.a || order.output!==localFiles.b ||
        order.times?.length!==2 || sequences.length!==2 || !order.times.every((clock,k)=>{
            const m=metadata?.[k], frames=sequences[k];
            return m?.fileDecode && m.wholeMovie && !m.fileFallback && !m.overview && !m.seek &&
                m.decoded===frames.length && m.retained===frames.length && Array.isArray(clock) &&
                clock.length===frames.length && clock[0]===0 && clock.every((t,i)=>
                    Number.isSafeInteger(t) && (!i || t>clock[i-1]) && t===frames[i].timeUs && !frames[i].interrupted);
        })) return null;
    if (metadata[1].encoderRectangle!==order.rectangle) return null;
    const [a,b]=order.times, proof=order.provenance;
    if (proof?.schema!=='videobench.encode-order.v1' || !Array.isArray(proof.sources) ||
        proof.sources.length!==b.length || proof.sources[0]!==0 || (!proof.repeated && !proof.dropped && !order.rectangle &&
            !(order.av1 && proof.sameClock===true && a.length===b.length && a.every((t,i)=>t===b[i] && proof.sources[i]===i)))) return null;
    const pairs=[];
    for (let i=0;i<b.length;i++) {
        const source=proof.sources[i];
        if (!Number.isInteger(source) || source<0 || source>=a.length ||
            a[source]>b[i] || a[source+1]<=b[i] || (i && source<proof.sources[i-1])) return null;
        // First encoded occurrence only, as in the VMAF report. The other
        // pictures remain available through the existing gap inspection.
        if (!i || source!==proof.sources[i-1]) pairs.push({reference:source,candidate:i});
    }
    return pairs.length && proof.repeated===b.length-pairs.length && proof.dropped===a.length-pairs.length ? pairs : null;
}
function encodeOrderNote(data) {
    const order=data.encodeOrder;
    return order ? 'Encoder order · '+data.pairs.length+' unique source pictures · '+order.repeated+
        ' repeated outputs · '+order.dropped+' skipped inputs.'+
        (data.metadata?.[1]?.encoderRectangle?' Active picture only · saved bars excluded.':'') : '';
}
let droppedB = false;
let completed = null;
let batch=null;
let savedPair=null;
const batchSlot=()=>Math.max(0,activeVariant);
function currentBatch() {
    return batch && batch.master===localFiles.a && batch.outputs[batchSlot()]===localFiles.b ? batch : null;
}
function defaultPreview(settings) {
    return settings && !settings.avc && !settings.picture && settings.scan.every(v=>v==='off');
}
function previousMap(saved,slot,startMs,lengthMs,cueMs) {
    if (saved && saved.startMs===startMs && saved.lengthMs===lengthMs && saved.tracks[slot].cueMs===cueMs)
        return saved.tracks[slot].report;
    return null;
}
function batchSnapshot(b,settings) {
    const active=batchSlot(),startMs=settings.starts.a/1000;
    const lengthMs=settings.span===null?null:Math.round(settings.span*1000);
    const tracks=b.outputs.map((file,i)=>{
        const cueMs=i===active?settings.starts.b/1000:Math.round(Number(variants[i].cue)*1000);
        const parked=variants[i]?.saved;
        const snapshot=i===active?comparisonSnapshot():
            parked?.files.a===b.master && parked.files.b===file ? parked.snapshot : null;
        const data=snapshot?.result;
        if (!data || data.starts.a!==startMs*1000 || data.starts.b!==cueMs*1000 || snapshot.span!==settings.span)
            return {cueMs,report:previousMap(b.saved,i,startMs,lengthMs,cueMs)};
        if (!defaultPreview(snapshot)) throw Error('Custom preview');
        // Parked identical recordings share one sequence of timestamps.
        const timesUs=data.sequences.map(seq=>(seq||data.sequences[0]).map(frame=>frame.timeUs));
        const pairs=data.pairs.map(p=>[p.reference,p.candidate,p.distance,p.mse]);
        const gap=i===active?gapCursor():parked?.gap;
        return {cueMs,report:{timesUs,pairs,position:pairs.length?snapshot.position:0,
            ...(gap==null?{}:{gapStep:gap}),
            skipped:data.skipped,truncated:data.truncated,seek:!!data.seek}};
    });
    for (const [i,track] of tracks.entries()) {
        const previous=b.saved?.tracks[i];
        const old=previous && previous.cueMs===track.cueMs &&
            b.saved.startMs===startMs && b.saved.lengthMs===lengthMs ? previous.measurement : undefined;
        const measurement=trackMeasurement(i,variants[i]?.measurement || old);
        if (measurement) track.measurement=measurement;
    }
    const history=[...(b.saved?.history||[]),[active,tracks[active].report?.pairs.length||0,Date.now()]].slice(-24);
    return {schema:'videobench.queue-review.v1',sha256:b.review.queue_sha256,active,startMs,lengthMs,
        split:$('split').valueAsNumber,tracks,history};
}
function gapCursor() {
    return gapStep ? $('review-timeline').valueAsNumber-1 : null;
}
function resumeGap(cursor) {
    if (cursor==null || !review?.steps[cursor] || review.steps[cursor].pair!=null) return false;
    // The pair cursor was restored first. Repaint the saved gap even if
    // Cadence is hidden, without waking hidden charts on playback frames.
    reviewVisit(cursor,undefined,true);
    return true;
}
function samePreviewMap(old) {
    return !!old?.pairs.length && old.seek===!!result.seek && old.pairs.length===result.pairs.length &&
        old.timesUs.every((times,k)=>times.length===result.sequences[k].length &&
            times.every((t,n)=>t===result.sequences[k][n].timeUs)) &&
        result.pairs.every((p,n)=>p.reference===old.pairs[n][0] && p.candidate===old.pairs[n][1]);
}
function resumeBatchPosition(settings) {
    const b=currentBatch(),i=batchSlot();
    if (!b?.resume.delete(i) || !defaultPreview(settings)) return;
    const old=previousMap(b.saved,i,settings.starts.a/1000,settings.span===null?null:Math.round(settings.span*1000),
        settings.starts.b/1000);
    if (!samePreviewMap(old)) return;
    $('split').value=b.saved.split;
    if (old.gapStep==null) visit(old.position);
    else resumeGap(old.gapStep);
}
const localFiles = {a:null,b:null};
function comparisonFiles() {
    return localFiles.a && localFiles.b ? {...localFiles} : null;
}
function comparisonSettings() {
    if (!updateLength() || sides.some(side => !$('start-'+side).validity.valid)) return null;
    const starts = Object.fromEntries(sides.map(side => [side,Math.round($('start-'+side).valueAsNumber*1e6)]));
    if (!sides.every(side => Number.isSafeInteger(starts[side]) && starts[side]>=0)) return null;
    const span = $('span-seconds').valueAsNumber;
    return {starts,scan:sides.map(scanMode),picture:pictureKey(),span:Number.isFinite(span) ? span : null,avc:trustedPreview && $('avc-control').checked};
}
function sameComparison(data, settings) {
    const current = comparisonSettings();
    return current && (settings.picture ?? null)===current.picture && settings.avc === current.avc && settings.span === current.span &&
        sides.every((side,i) => data.starts[side] === current.starts[side] &&
            (settings.scan?.[i] ?? 'off') === current.scan[i]);
}
function comparisonSnapshot() {
    // The legacy saved preview requires hash distances. Keep encoder-order
    // evidence in this session and the explicit VMAF report instead.
    if (task || !completed || !result || result.encodeOrder || !sameComparison(result,completed) ||
        sides.some(side => completed.files[side] !== localFiles[side])) return null;
    return {result, position:picturePosition, split:$('split').valueAsNumber,
        side:result.side ?? 0, positions:result.positions?.slice() || [0,0],
        span:completed.span, avc:completed.avc, scan:completed.scan, picture:completed.picture, ratings:ratings.snapshot()};
}
function showRatings(votes) {
    const label = variants[activeVariant]?.file.name || $('name-b').textContent;
    ratings.show(result,{reference:deckId.a,encode:deckId.b,slot:Math.max(1,activeVariant+1),
        count:variants.length||1, span:completed.span,desktop,key:ratingKey(completed.files,completed),
        variant:label.match(/^VB0[1-6](?=-)/)?.[0] || ''},votes);
}
function labelVariant(item, ready) {
    item.option.textContent = item.title + (ready ? ' ✓' : '');
}
function invalidateComparisons(side,keepEvidence=false) {
    completed = null;
    for (const item of side==='b' ? variants.slice(activeVariant,activeVariant+1) : variants) {
        item.saved = null;
        if (!keepEvidence) {
            item.outcome=null;
            item.measurement=null;
            if (item.archived) {
                item.archived=null;
                item.stale=true;
                if (item===variants[activeVariant]) {
                    savedPair=null;
                    $('tape-review').hidden=true;
                    $('tape-review').replaceChildren();
                }
            }
        }
        labelVariant(item,false);
    }
}
function markComplete(settings, votes, parked=false) {
    const originals=comparisonFiles();
    if (!originals || !settings || result.partial.some(Boolean) || !sameComparison(result,settings)) return;
    completed = {...settings, files:originals};
    // Preserve numbers when the pixels are parked, replayed or discarded.
    // Inspect, cancellation and failed comparisons never create evidence.
    // Restoring the same in-window pixels leaves the paired review intact.
    if (!parked && !result.encodeOrder && encodePair && variants[activeVariant]?.file===originals.b) {
        variants[activeVariant].stale=false;
        variants[activeVariant].outcome=desktop ? {
            preview:nativePreview(result), readings:result.pairs.map(p=>[p.distance,p.mse])
        } : {...tapeReport(), startUs:sides.map(k=>result.starts[k]),
            lengthUs:settings.span===null?null:Math.round(settings.span*1e6),avcRequested:settings.avc};
    }
    if (result.pairs.length) showRatings(votes);
    if (variants[activeVariant]) labelVariant(variants[activeVariant],true);
}
// Only for a validated saved result and the selected original files. Keep
// navigation and CSV in the same display path as a freshly finished run.
function showComparison(snapshot,parked=false,assume709=false) {
    const data=snapshot?.result;
    if (task || !comparisonFiles() || !data || data.partial.some(Boolean) || data.tones ||
        data.metadata.some(m=>!m || m.remote) || !sameComparison(data,snapshot)) return false;
    reset('Reopening comparison…');
    result=data;
    $('split').value=snapshot.split;
    present(false,data.skipped,data.truncated,data.seek,data.identical,data.partial);
    // Repaint the verified score before seeking, even if Report or VMAF
    // is already active and no tab activation event will be sent.
    vmaf.recall(assume709);
    if (data.pairs.length) visit(snapshot.position);
    else {
        result.positions=snapshot.positions.slice();
        selectDeck(snapshot.side);
    }
    // Set even the hidden instruments once on recall. Ordinary playback
    // continues to update only the active tab on each frame.
    meter.update(picturePosition);
    desk.update(picturePosition,true);
    signals.update(picturePosition);
    markComplete(comparisonSettings(),snapshot.ratings,parked);
    // Restore the link from this result only, without starting another scan.
    const sound=measuredAudio(data);
    if (sound) reportLine('report-sound',sound,'audio');
    sync();
    desk.refresh();
    return true;
}
// Six slots at most. A parked comparison keeps up to 16 MiB of decoded
// pixels. Larger previews move to immutable, tab-owned Blobs so the browser
// can page them out. They retain exact RGBA bytes, never the original files.
// Each input is already bounded by DECK_PIXELS and OVERVIEW_LIMIT.
function parkVariant() {
    const item=variants[activeVariant];
    if (!item) return;
    // Scoring can finish independently of preview decoding.
    if (encodePair || currentBatch()) item.measurement=trackMeasurement(activeVariant);
    const snapshot=comparisonSnapshot();
    if (!snapshot) return;
    const sequences=result.sequences;
    let bytes=0;
    for (const seq of new Set(sequences)) for (const {image} of seq) bytes+=image.data.byteLength;
    let pixels;
    if (bytes > 16*1024*1024) {
        pixels=[];
        const saved=sequences.map((seq,i)=>{
            if (i && seq===sequences[0]) return null;
            pixels[i]=new Blob(seq.map(s=>s.image.data));
            return seq.map(({image,...sample})=>({...sample,width:image.width,height:image.height}));
        });
        snapshot.result={...result,sequences:saved};
    }
    const score=variants.length>1 && fileMeasurement();
    item.saved={snapshot, pixels, files:completed.files, blob:files.b, gap:gapCursor(),
        graph:score?{score,data:item.measurement?.vmaf_graph || vmaf.tapeGraph()}:null,
        assume709:$('vmaf-assume').checked, reviewCopy:reviewCopy.snapshot()};
}
async function unpackVariant({snapshot,pixels},signal) {
    const sequences=[];
    for (const [i,seq] of snapshot.result.sequences.entries()) {
        if (!seq) {sequences.push(sequences[0]);continue;}
        const buffer=await pixels[i].arrayBuffer();
        check(signal);
        let offset=0;
        sequences.push(seq.map(({width,height,...sample})=>{
            const rgba=new Uint8ClampedArray(buffer,offset,width*height*4);
            offset+=rgba.byteLength;
            return {...sample,image:new ImageData(rgba,width,height)};
        }));
    }
    return {...snapshot,result:{...snapshot.result,sequences}};
}
function clearVariants() {
    batch=null;
    encodePair = null;
    variants = [];
    activeVariant = -1;
    quickBRecall = null;
    droppedB = false;
    $('variant').replaceChildren();
    show('variant-switch',false);
}
// Generated MP4 reviews own a TS export, never a transport program.
const transportReviews=new WeakMap();
function issuedTransportTicket(ticket) {
    return variants.some(t=>transportReviews.get(t.file)?.issued.has(ticket));
}
function distinctTransportTakes(files) {
    return new Set(files.map(f=>JSON.stringify([f.name,f.size,f.lastModified]))).size===files.length;
}
// The native grant belongs to this selection, never to a display name.
const stoppedSelections=new WeakMap();
function stoppedProgramB() {
    const grant=selected.b, take=stoppedSelections.get(grant), r=recordings.b;
    if (!take || nativePrograms.b!==grant || r?.selection!==grant || r.file!==take.file ||
        r.loading || r.reviewOnly || fromURL.b || droppedB || packetOnly.b || savedB ||
        localFiles.b!==take.file || files.b!==take.file || take.file.transportTrim ||
        isTransportPreview(take.file) || playbackProxy('b') || transportReviews.has(take.file) ||
        (variants.length && variants[activeVariant]?.file!==take.file)) return null;
    return take.token;
}
function rememberOriginal(grant,file,reply) {
    originalSizes.set(file,reply.originalSize);
    originalTransports.set(grant,{ticket:reply.originalTS,bytes:reply.originalSize,file});
}
// A macOS playback copy can outlive the transport file it represents. Keep
// the current take and cue until the native picker has renewed the grant.
async function restoreVariant(index,picks=null) {
    const priorList=variants, priorFile=localFiles.b;
    const previousSlot=activeVariant, current=variants[previousSlot], target=variants[index];
    const file=picks ? picks[0] : target.file, expected=originalSizes.get(file);
    const describe=f=>({name:f.name,size:f.size,modified:f.lastModified});
    const hold=task={controller:new AbortController(),background:true,restoring:true};
    try {
        sync();
        const recalling=!picks && variants.some(t=>transportReviews.has(t.file));
        if (recalling && !distinctTransportTakes(av1PriorFiles())) return null;
        const request={op:'select',side:'b',slot:index,...describe(file)};
        if (picks) request.pickerSlots=picks.map(describe);
        else {
            request.previousSlot=previousSlot;
            if (quickBRecall) Object.assign(request,{source:'quickRecall',token:quickBRecall});
        }
        if (expected) request.originalSize=expected;
        const reply=await desktop.postMessage(request);
        if (task!==hold || priorList!==variants || priorFile!==localFiles.b ||
            activeVariant!==previousSlot || (!picks && (current!==variants[previousSlot] ||
            target!==variants[index] || current?.file!==priorFile))) return null;
        const review=transportReviews.get(file);
        if (review) {
            if (picks || !expected || target.file!==file) return null;
            const ticket=transportReviewTicket(reply,expected);
            if (issuedTransportTicket(ticket)) return null;
            review.issued.add(ticket);
            return reply;
        }
        if (reply===true && !expected) return true;
        if (!expected && reply?.selected===true && reply.transportProgram===true && reply.stoppedProgram) return reply;
        if (!expected && pickedAV1Token(reply,file)) return reply;
        if (recalling && !expected) return null;
        if (reply?.selected===true && reply.transportProgram===true &&
            typeof reply.originalTS==='string' && reply.originalTS &&
            Number.isSafeInteger(reply.originalSize) && reply.originalSize>0 &&
            (!expected || expected===reply.originalSize)) return reply;
    } catch {
        // A refused native request leaves the current grant untouched.
    } finally {
        if (task===hold) task=null;
    }
    return null;
}
async function switchVariant(index,automatic=false,restored=null) {
    if (!variants[index] || index===activeVariant) return;
    const target=variants[index];
    const restore=desktop && activeVariant>=0 && !droppedB && !restored;
    if (restore) $('variant').value=String(activeVariant);
    if (automatic && interruptPreview(()=>{
        if (target===variants[index]) switchVariant(index,true,restored);
    })) return;
    if (task) return;
    if (restore) {
        restored=await restoreVariant(index);
        if (!restored) {
            sync();
            status('Could not reopen this take. Check the original file and choose it again.',true);
            return;
        }
    }
    parkVariant();
    if (activeVariant >= 0) {
        variants[activeVariant].cue = $('start-b').value;
        variants[activeVariant].scan = scanMode('b');
        if (desktop) variants[activeVariant].levels = [$('range-b').value,$('crop-b').value];
    }
    const item = variants[index];
    const reviewOpen=item.review && $('tape-review').querySelector('details')?.open;
    activeVariant = index;
    deckId.b = item.id;
    choose('b',item.file,false,null,false,restored);
    if (item.review && queuePairs.get(localFiles.a)?.has(item.file)) item.review(reviewOpen);
    $('start-b').value = item.cue;
    if (desktop && item.levels) [$('range-b').value,$('crop-b').value]=item.levels;
    if (desktop && item.scan && item.scan!=='off') {
        $('scan-b').value=item.scan;
        vmaf.changed();
    }
    $('variant').value = String(index);
    display('variant-count','B '+(index+1)+' / '+variants.length);
    reset('Encode '+(index+1)+' selected','Ready to play.',localEncodes.has(item.file));
    if (encodePair) showArchivedTrack();
    const saved = item.saved;
    if (saved && sides.every(side=>saved.files[side]===localFiles[side]) &&
        sameComparison(saved.snapshot.result,saved.snapshot)) {
        const controller=new AbortController();
        try {
            let snapshot=saved.snapshot;
            if (saved.pixels) {
                task={controller,background:true};
                status('Reopening comparison…');
                sync();
                snapshot=await unpackVariant(saved,controller.signal);
                check(controller.signal);
                task=null;
            }
            files.b=saved.blob;
            if (showComparison(snapshot,true,saved.assume709)) {
                resumeGap(saved.gap);
                reviewCopy.restore(saved.reviewCopy);
                item.saved=null;
                return;
            }
        } catch {
            task=null;
            if (variants[activeVariant]!==item) return;
            reset('Could not reopen this comparison','Choose Compare clips for the selected files.');
        }
    }
    item.saved=null;
    labelVariant(item,false);
    sync();
    status(files.a ? 'Reference A stays loaded.' : 'Load a reference to compare.');
    if (automatic && !item.review && !item.outcome && !item.archived) previewOnLoad();
}
// Some native pickers update the visible option before committing change on blur.
// switchVariant ignores a repeated index, including the subsequent change event.
for (const event of ['input','change'])
    $('variant').addEventListener(event,e=>switchVariant(Number(e.target.value),true));
function select(side, list, {remote=false,dropped=false,automatic=false,savedMovie=false,initialGrant=null}={}) {
    if (!list.length) return;
    const references=side==='a' && !remote && list.length>1;
    // Recheck room if this pick resumes after an automatic preview stops.
    if (references && !tapeSet.roomForSources(list.length)) return status(tapeSet.limit,true);
    if (automatic && interruptPreview(()=>select(side,list,{remote,dropped,automatic,savedMovie,initialGrant}))) return;
    if (task) return;
    if (!remote && !savedMovie && Array.from(list).some(f=>/\.ts$/i.test(f.name))) {
        if(list.length!==1)return status('Scan one TS recording per deck.',true);
        return scanRecording(side,list[0],{automatic});
    }
    if (references) {
        for (const file of list) tapeSet.add({file});
        list=[list[0]];
    }
    if (side === 'b') {
        if (!remote && list.length>1) {
            if (list.length>6 || Array.from(list).some(file=>!file.size)) {
                $('b').value = '';
                status('Choose up to six nonempty encodes for B.', true);
                return;
            }
            if (desktop && automatic && !dropped && !initialGrant) {
                const picks=Array.from(list);
                return restoreVariant(0,picks).then(grant=>{
                    if (!grant) {
                        sync();
                        status('Both decks unchanged. Check each original file and choose distinct takes for B.',true);
                        return;
                    }
                    select(side,picks,{automatic:true,initialGrant:grant});
                });
            }
            clearVariants();
            droppedB = dropped;
            variants = Array.from(list,(file,i)=>{
                const name = file.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,128);
                const title=(i+1)+' · '+name, option=new Option(title, String(i));
                $('variant').add(option);
                return {file,cue:'0',id:++selectionId,title,option};
            });
            show('variant-switch',true);
            switchVariant(0,automatic,initialGrant);
            return;
        }
        clearVariants();
        droppedB = dropped;
    }
    deckId[side] = ++selectionId;
    const file = list[0];
    if (!files.a && !files.b) setAnalysisLength();
    const limit = remote ? URL_MIB : Infinity;
    const valid = list.length === 1 && file && file.size > 0 && file.size <= limit * 1024 * 1024;
    for(const id of sides)if(id!==side && !files[id] && !packetOnly[id] && !(id==='b' && savedB) &&
        !(savedMovie && side==='b' && savedTakes.some(t=>t.original)))choose(id,null);
    choose(side, valid ? file : null, remote,null,savedMovie && valid);
    const ready = files.a && files.b;
    const local = !fromURL.a && !fromURL.b;
    reset(ready ? 'Ready to compare' : 'Deck loaded',
        ready ? 'Choose Play to watch both pictures.' : 'Add a second clip for a comparison.',
        valid && localEncodes.has(file));
    sync();
    if(valid && automatic && !remote && !$('auto-preview').checked) queueScannedPair();
    if (!valid) status('Choose one nonempty video per deck.', true);
    else if (av1Playback.has(file)) status(av1PlaybackNote);
    else if (desktop && file?.name.endsWith(' (AV1 playback).mp4')) status('AV1 · Playing an H.264 copy. Preview readings use this copy. Encoding and VMAF use the original.');
    else if (isTransportPreview(file)) status('Temporary TS preview. Measurements describe this converted copy. Choose the original for VMAF or encoding.');
    else status(local ? 'Play or analyze the loaded clips.' :
        ready ? 'Keep this tab visible during analysis.' : 'Analyze one deck or add a second clip to compare.');
    if (valid && automatic) previewOnLoad();
}
for (const side of sides) {
    const start = $('start-'+side);
    function changed() {
        if (task || !files[side]) return;
        cancelPreviewStart();
        invalidateComparisons(side);
        if (result || movie || trial.saved) reset('Start changed', 'Run the preview again to apply the new times.');
        status('Start times changed. Ready to play.');
        sync();
    }
    start.addEventListener('input', changed);
    start.addEventListener('change',previewAfterEdit);
    for (const [action,delta] of [['back',-1],['ahead',1],['zero',0]]) {
        $(action+'-'+side).addEventListener('click', () => {
            const value = delta ? Math.max(0, (start.valueAsNumber || 0) + delta) : 0;
            if (value===0 && start.valueAsNumber===0) {
                feedback('Deck '+side.toUpperCase()+' is already at the beginning.');
                return;
            }
            start.value = String(Math.round(value*1000)/1000);
            changed();
            previewAfterEdit();
        });
    }
    const zone = $('pick-' + side);
    const chooser=$(side);
    const choosing='Opening file picker for deck '+side.toUpperCase()+'…';
    const clearPickerNotice=()=>{
        if (receipt.textContent===choosing) receipt.hidden=true;
    };
    // Keep the native picker in the original tap. Photos can take a moment to appear.
    chooser.addEventListener('click',()=>feedback(choosing));
    chooser.addEventListener('cancel',clearPickerNotice);
    // Reject the entire local pick before it can interrupt a preview,
    // discard the program selection or replace B's other encodes.
    function loadFiles(files,dropped=false) {
        const list=Array.from(files);
        if (!list.length) return;
        if (!dropped) chooser.value='';
        if (list.some(f=>/\.(?:m3u8?|m4s|cmfv|cmfa)$/i.test(f.name) ||
            /^(?:application|audio)\/(?:vnd\.apple\.|x-)?mpegurl$/i.test(f.type))) {
            status('Both decks unchanged. Local HLS playlists and fragments can’t open alone. Choose one .ts recording or a complete MP4.',true);
            return;
        }
        if (list.length>1 && list.some(f=>/\.ts$/i.test(f.name)))
            return status('Both decks unchanged. Open one TS recording at a time.',true);
        if (desktop && side==='a' && list.length>1)
            return status('Both decks unchanged. Choose a single reference for A in the Mac app.',true);
        if (list.length>6 || list.some(f=>!f.size))
            return status('Both decks unchanged. Choose one to six nonempty video files.',true);
        select(side,list,{dropped,automatic:true});
    }
    chooser.addEventListener('change',e=>{
        clearPickerNotice();
        loadFiles(e.target.files);
    });
    zone.addEventListener('dragover', e => {
        e.preventDefault();
        if (!task || task.automatic) zone.classList.add('over');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => {
        e.preventDefault();
        zone.classList.remove('over');
        loadFiles(e.dataTransfer.files,true);
    });
}
// Prevent dropping a file outside a picker from navigating away.
for (const event of ['dragover', 'drop']) window.addEventListener(event, e => e.preventDefault());

class ClipError extends Error {}
class RetryPreview extends Error {}
class RetryClock extends ClipError {}

// A pending File read cannot be cancelled by the page. Settle our wait on Stop
// and ignore a late response. Only the 256-byte container prefix is read here.
function readHeader(file, side, signal) {
    check(signal);
    return new Promise((resolve, reject) => {
        const abort = () => settle(reject, signal.reason);
        const deadline = setTimeout(() => settle(reject, new ClipError(side +
            ' · Could not read the file. Save it on this device and try again.')), READ_LIMIT);
        function settle(done, value) {
            clearTimeout(deadline);
            signal.removeEventListener('abort', abort);
            done(value);
        }
        signal.addEventListener('abort', abort, {once:true});
        identify(file, side).then(mime => settle(resolve, mime), err => settle(reject, err));
    });
}
// Equal names, sizes and modification dates do not establish file identity.
// Compare small slices, never buffer two entire phone recordings. If the check
// runs out of time, the ordinary independent decoder is still available.
async function sameBytes(a, b, signal) {
    if (a.size !== b.size || fromURL.a || fromURL.b) return false;
    check(signal);
    const reader = new FileReader();
    // A large local recording can take longer than six seconds on a phone.
    // Bound each read independently and let Stop interrupt the whole check.
    let deadline;
    const stop = () => reader.abort();
    signal.addEventListener('abort', stop, {once:true});
    const read = chunk => new Promise((resolve, reject) => {
        check(signal);
        clearTimeout(deadline);
        deadline = setTimeout(stop, 6000);
        reader.onload = () => resolve(new Uint8Array(reader.result));
        reader.onerror = reader.onabort = reject;
        reader.readAsArrayBuffer(chunk);
    });
    try {
        const stride = 1024 * 1024;
        for (let pos = 0; pos < a.size; pos += stride) {
            const end = Math.min(pos + stride, a.size);
            const x = await read(a.slice(pos, end));
            const y = await read(b.slice(pos, end));
            if (x.length !== end-pos || x.length !== y.length) return false;
            for (let i = 0; i < x.length; ++i) if (x[i] !== y[i]) return false;
            if ((pos / stride) % 8 === 7)
                display('help', 'Checking local copies · '+Math.floor(100*end/a.size)+'%');
        }
        check(signal);
        return true;
    } catch {
        check(signal);
        return false;
    } finally {
        clearTimeout(deadline);
        signal.removeEventListener('abort', stop);
    }
}

function check(signal) {
    if (signal.aborted) throw signal.reason;
}
function grid(aspect, pixels = PREVIEW_PIXELS) {
    // At most 57,600 RGBA pixels per sample, including portrait clips.
    const w = Math.floor(Math.sqrt(pixels * aspect));
    const h = Math.floor(Math.sqrt(pixels / aspect));
    return [w, h];
}
function canvas(w, h) {
    const el = document.createElement('canvas');
    el.width = w;
    el.height = h;
    const ctx = el.getContext('2d', {alpha:false, willReadFrequently:true});
    if (!ctx) throw new ClipError('A canvas could not be created. Try a shorter sample.');
    return ctx;
}
async function identify(file, side) {
    // Restrict local blobs to self-contained video containers. Never resolve a
    // filename as a URL or interpret a user-provided playlist or HTML document.
    const head = new Uint8Array(await file.slice(0, 256).arrayBuffer());
    const prefix = String.fromCharCode(...head);
    if (head.length >= 16 && prefix.slice(4, 8) === 'ftyp')
        return prefix.slice(8, 12) === 'qt  ' && file.type === 'video/quicktime' ? 'video/quicktime' : 'video/mp4';
    if (prefix.startsWith('\x1a\x45\xdf\xa3') && prefix.includes('webm')) return 'video/webm';
    throw new ClipError(side + ' needs a local MP4, MOV or WebM file.');
}
// A separate worker owns one complete batch for this deck. Release the
// decoder, the packet index and the scratch canvas together on every exit.
function previewBatch(request, signal) {
    return new Promise(resolve => {
        let worker, timer, settled = false;
        const cancel = () => stop(null);
        function stop(rows) {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort',cancel);
            clearTimeout(timer);
            worker?.terminate();
            resolve(rows);
        }
        if (signal.aborted) return cancel();
        try {
            worker = new Worker(new URL('./engine/capture-worker.js?v=studio1815',import.meta.url),{type:'module'});
            signal.addEventListener('abort',cancel,{once:true});
            timer = setTimeout(cancel,15000);
            worker.onerror = event => { event.preventDefault(); cancel(); };
            worker.onmessageerror = cancel;
            worker.onmessage = ({data}) => {
                const {capacity,start,end,width,height} = request;
                const valid = Array.isArray(data) && data.length >= 3 && data.length <= capacity &&
                    data.every(({timeUs,image},i)=>Number.isSafeInteger(timeUs) && timeUs >= start && timeUs < end &&
                        (!i || timeUs > data[i-1].timeUs) && image instanceof ImageData &&
                        image.width === width && image.height === height);
                stop(valid ? data : null);
            };
            worker.postMessage(request);
        } catch { cancel(); }
    });
}

function validSize(video,remote) {
    const w = video.videoWidth, h = video.videoHeight;
    const maxSide = remote ? 1920 : 3840;
    return w >= 32 && h >= 32 && w <= maxSide && h <= maxSide && w*h <= maxSide*maxSide*9/16 && w/h <= 4 && w/h >= .25;
}
function pictureSizeProblem(video, remote, localCopy='') {
    // Audio metadata can arrive without a video size. This alone cannot
    // establish either a resolution violation or an unsupported codec.
    if (!video.videoWidth || !video.videoHeight)
        return 'The browser didn’t report a picture size. '+(localCopy
            ? 'Open ENC to check whether you can make an H.264 MP4 on '+localCopy+', or try another browser.'
            : 'Try a compatible H.264 MP4 or another browser.');
    if (!validSize(video, remote))
        return 'Use a picture up to ' + (remote ? '1080p' : '4K UHD') + ', with an aspect ratio between 1:4 and 4:1.';
    return '';
}
function samePixels(a, b) {
    if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return false;
    for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
    return true;
}
// Keep a retry only when one complete pass includes every original
// timestamp and its pixels. Never combine pictures from different passes.
function improvesCapture(prior, next) {
    if (next.partial || next.truncated || next.samples.length < prior.samples.length) return false;
    if (next.samples.length === prior.samples.length && (!prior.skipped || next.skipped)) return false;
    let j = 0;
    return prior.samples.every(({timeUs, image}) => {
        while (j < next.samples.length && next.samples[j].timeUs < timeUs) j++;
        const other = next.samples[j++];
        return other?.timeUs === timeUs && samePixels(image, other.image);
    });
}
class RetryPlayback extends Error {}
function capture(file, mime, side, remote, signal, expected, seek, progress, startUs = 0, rate = .5, preview = false) {
    return new Promise((resolve, reject) => {
        const video = document.createElement('video');
        check(signal);
        const error = message => new ClipError(side + ' · ' + message);
        const span = $('span-seconds').valueAsNumber;
        const endUs = remote ? CLIP_SECONDS * 1e6 :
            Number.isFinite(span) ? startUs + Math.round(span * 1e6) : Number.MAX_SAFE_INTEGER;
        if (!Number.isSafeInteger(startUs) || startUs < 0 || !Number.isSafeInteger(endUs))
            return reject(error('Choose a nonnegative start time in seconds.'));
        if (remote && startUs !== 0)
            return reject(error('URL previews must start at zero. Choose a local file to select a start time.'));
        if (!seek && typeof video.requestVideoFrameCallback !== 'function')
            return reject(new RetryPreview());
        video.defaultMuted = true;
        video.muted = true;
        video.playsInline = true;
        video.disableRemotePlayback = true;
        video.disablePictureInPicture = true;
        // Ask for local picture data before the first paused presentation.
        // Keep remote and windowed loads on their normal metadata path.
        const preloadLocal = !remote && !startUs && file.size <= 256 * 1024 * 1024 &&
            (!preview || preview.attempted);
        video.preload = seek || preloadLocal ? 'auto' : 'metadata';
        const playback=playableFile(file);
        const url = URL.createObjectURL(playback.slice(0, playback.size, mime));
        const samples = [];
        const segment = remote && !seek && hlsSegments.has(file);
        // Keep the original media clock on both capture paths. Only the progress
        // display and the 10 Hz sampling grid are relative to the chosen start.
        let truncated = startUs !== 0, durationUs, limitUs;
        let finished = false, callback, ctx, aspect, width, height, lastPresented = 0, skipped = false;
        const abort = () => finish(signal.reason);
        let idle, deadline, poll, target = startUs, pending = false, partial = false;
        let waiting = false, manual = false;
        let callbackMisses = 0;
        let presentationTimer, pendingUs;
        let startTimer, paintTimer, primedZero = false;
        let provisionalUs;
        let previewController, avc = false;
        // A browser can announce a future picture, then walk its clock back.
        // Keep these events separate from losses on committed presentations.
        const corrections = [];
        let bucketUs = 0, capacity, lastBucket = -1;
        const resume = $('resume-deck');
        // A normal playing local decoder can retain its frame list and clock
        // in place. Never stitch together two different decode attempts.
        const job=task;
        let parked=false;
        if (job?.automatic && job.controller.signal===signal && !desktop && !seek && !remote) {
            job.holdReader=()=>{
                if (finished || waiting || !samples.length || video.ended || video.paused ||
                    provisionalUs!==undefined || pendingUs!==undefined || startTimer!==undefined) return false;
                parked=true;
                video.pause();
                clearTimeout(idle);
                clearTimeout(deadline);
                status('Analysis paused. Return to this tab to continue.');
                return true;
            };
            job.continueReader=()=>{
                if (!parked || finished || signal.aborted) return;
                parked=false;
                status('Continuing analysis of '+side+'…');
                expectProgress(8000);
                video.play().catch(stalled);
            };
        }
        function stalled() {
            if (finished || waiting || parked) return;
            if (!remote && samples.length >= 3 && (seek || samples.at(-1).timeUs - samples[0].timeUs >= 250000)) {
                partial = skipped = true;
                return finish();
            }
            if (!seek) return finish(new RetryPreview());
            if (manual) return finish(error('Playback did not advance. Save the video on this device and retry.'));
            // iOS can require a tap on this particular media element. Keep the
            // other deck and start playback synchronously in the click handler.
            waiting = true;
            pending = false;
            clearTimeout(idle);
            clearTimeout(deadline);
            display('placeholder', 'Playback paused on ' + side);
            display('help', 'Tap below to continue the comparison.');
            status('Waiting for playback permission on ' + side + '.');
            resume.textContent = 'Tap to play ' + side;
            resume.onclick = () => {
                if (finished || !waiting) return;
                waiting = false;
                manual = true;
                show('resume-deck', false);
                display('placeholder', 'Starting ' + side + '…');
                display('help', 'Keep this tab visible');
                clearTimeout(deadline);
                deadline = setTimeout(stalled, DECK_LIMIT);
                expectProgress(8000);
                try {
                    // A blocked paused seek may need to be issued again on this tap.
                    if (ctx && target) video.currentTime = target / 1e6;
                    video.play().catch(() => finish(error('Playback was blocked. Open the file locally and retry.')));
                } catch { finish(error('The browser could not play this clip.')); }
            };
            show('resume-deck', true);
            deadline = setTimeout(() => finish(error('Playback paused. Choose Analyze and tap Play when prompted.')), 60000);
        }
        deadline = setTimeout(stalled, DECK_LIMIT);
        function expectProgress(ms = IDLE_LIMIT) {
            if (parked) return;
            clearTimeout(idle);
            idle = setTimeout(stalled, ms);
            // Limit inactivity, never the running time of a healthy local decoder.
            if (!remote) {
                clearTimeout(deadline);
                deadline = setTimeout(stalled, DECK_LIMIT);
            }
        }
        function unsettledClock() {
            if (rate === .5 && !remote && !startUs && !truncated &&
                durationUs <= 2500000 && samples.length <= 60) {
                const err = new RetryClock(side + ' · The presentation clock jumped ahead of playback.');
                err.samples = samples;
                // A clock can jump after the last valid picture. An equal-size
                // replay must prove all its timestamps and pixels and be clean.
                err.skipped = true;
                return err;
            }
            return error('The presentation clock did not settle on the next picture.');
        }
        function completeAfterCorrection(quality) {
            // Only a full short local pass can reconcile its callback counter.
            // Require all provisional times to actually return, and a dense
            // zero-based grid through EOF. Never synthesize, retime or remove
            // samples. One microsecond allows for rounding fractional periods.
            const count = samples.length;
            if (skipped || remote || seek || truncated || partial || bucketUs ||
                count < 3 || count > 240 || durationUs > 4000000 ||
                quality?.totalVideoFrames !== count || quality.droppedVideoFrames !== 0 ||
                samples[0].timeUs !== 0) return false;
            return samples.every(({timeUs}, i) => Math.abs(timeUs - i * durationUs / count) <= 1) &&
                corrections.every(t => samples.some(s => s.timeUs === t));
        }
        function finish(err) {
            if (finished) return;
            if (!err && provisionalUs !== undefined)
                err = unsettledClock();
            // A finite duration must be confirmed before exposing any result.
            if (!err && segment) {
                try { checkSize(true); } catch (e) { err = e; }
            }
            finished = true;
            clearTimeout(deadline);
            clearTimeout(idle);
            clearInterval(poll);
            clearTimeout(startTimer);
            clearTimeout(paintTimer);
            clearTimeout(presentationTimer);
            if (job?.controller.signal===signal) {
                delete job.holdReader;
                delete job.continueReader;
            }
            resume.onclick = null;
            show('resume-deck', false);
            signal.removeEventListener('abort', abort);
            previewController?.abort();
            const videoDuration = video.duration;
            const quality = seek || avc ? null : video.getVideoPlaybackQuality?.();
            const reconciled = !err && corrections.length > 0 && completeAfterCorrection(quality);
            if (reconciled) {
                // No other interruption occurred. Keep raw callback counts visible.
                for (const sample of samples) sample.interrupted = false;
            } else if (corrections.length) skipped = true;
            const metadata = {width:video.videoWidth, height:video.videoHeight, duration:videoDuration,
                analysisDuration:(limitUs-startUs)/1e6, overview:!!bucketUs,
                mime, bytes:file.size, remote, seek, presented:quality?.totalVideoFrames,
                dropped:quality?.droppedVideoFrames, avc, avcFallback:!!preview && !avc,
                callbackMisses:seek || !lastPresented ? undefined : callbackMisses,
                clockCorrections:reconciled ? corrections.length : 0,
                retained:samples.length};
            // An intentional cutoff may already have presented the first frame outside the excerpt.
            // A browser total can exceed the saved samples even when all source
            // pictures arrived. A lost final callback can look identical.
            metadata.countMismatch = !bucketUs && !truncated && (quality?.totalVideoFrames ?? 0) > samples.length;
            // WebKit can report a zero or stale total even at EOF. A missing
            // final callback has no later callback to expose a counter jump.
            // Report a possible long hold only after four steady intervals.
            // Do not infer a missing frame count or change the sample list.
            metadata.uncertainTail = false;
            if (!err && quality && !remote && !bucketUs && !truncated && !partial &&
                quality.totalVideoFrames <= samples.length && samples.length >= 5) {
                const tail = samples.slice(-5);
                const step = (tail[4].timeUs - tail[0].timeUs) / 4;
                metadata.uncertainTail = step > 0 && durationUs - tail[4].timeUs >= 1.75 * step &&
                    tail.every((s,i) => Math.abs(s.timeUs - tail[0].timeUs - i * step) <= 1000);
            }
            const missed = skipped || metadata.countMismatch || metadata.uncertainTail;
            skipped = missed || !!quality?.droppedVideoFrames;
            video.onloadedmetadata = video.onended = video.onerror = video.onresize = null;
            video.onloadeddata = video.onseeked = video.oncanplay = null;
            video.ondurationchange = video.ontimeupdate = null;
            if (callback !== undefined) video.cancelVideoFrameCallback?.(callback);
            video.pause();
            video.removeAttribute('src');
            video.load();
            video.remove();
            // WebKit may still be cancelling a range read after load() detaches
            // the source. Stop playback immediately, then release the Blob
            // before allowing another job to start. No delay on normal reads.
            if (signal.aborted) {
                setTimeout(() => {
                    URL.revokeObjectURL(url);
                    reject(signal.reason);
                }, 100);
                return;
            }
            URL.revokeObjectURL(url);
            if (err) reject(err);
            else if (!seek && samples.length < 3 && (truncated || !samples.length || videoDuration >= 0.3)) reject(new RetryPreview());
            else if (samples.length < 3) reject(error(startUs
                ? 'Fewer than three pictures at this start time. Choose an earlier start.'
                : 'Fewer than three pictures were presented. Try a longer excerpt.'));
            else resolve({samples, metadata, aspect, skipped, missed, truncated, partial, seek, startUs, durationUs});
        }
        function checkSize(final = false) {
            const w = video.videoWidth, h = video.videoHeight;
            const problem = pictureSizeProblem(video, remote);
            if (problem) throw error(problem);
            if (aspect && Math.abs(w/h - aspect) > .001) throw error('The aspect ratio changed inside this clip.');
            // Firefox may resolve a fragmented MP4 duration only at EOF. Use the
            // URL ceiling for provisional storage and progress, never EXTINF as proof.
            if (segment && !final && video.duration === Infinity) {
                limitUs = endUs;
                return;
            }
            if (!Number.isFinite(video.duration) || video.duration <= 0)
                throw error('Choose a file with a known, positive duration.');
            durationUs = Math.round(video.duration * 1e6);
            if (startUs >= durationUs)
                throw error('Start must be before the end of this clip (' + video.duration.toFixed(3) + ' s).');
            limitUs = Math.min(endUs, durationUs);
            if (!Number.isSafeInteger(durationUs)) throw error('Invalid media duration.');
            if (durationUs > endUs && !remote) truncated = true;
            if (remote && video.duration > CLIP_SECONDS + .001) {
                throw error('For a URL, choose an excerpt of four seconds or less.');
            }
        }
        let interrupted = false;
        function sample(timeUs) {
            expectProgress();
            // Retain every presentation while it fits. For very long clips,
            // coarsen time buckets across the entire range, never cut the tail.
            if (bucketUs && Math.floor((timeUs-startUs)/bucketUs) === lastBucket) return;
            if (!remote && samples.length >= capacity) {
                bucketUs = Math.max(bucketUs * 2, Math.ceil((limitUs-startUs)/capacity), 1);
                let write = 0;
                lastBucket = -1;
                for (const prior of samples) {
                    const bucket = Math.floor((prior.timeUs-startUs)/bucketUs);
                    if (bucket !== lastBucket) samples[write++] = prior;
                    lastBucket = bucket;
                }
                samples.length = write;
            }
            if (bucketUs) {
                const bucket = Math.floor((timeUs-startUs)/bucketUs);
                if (bucket === lastBucket) return;
                lastBucket = bucket;
            }
            ctx.drawImage(video, 0, 0, width, height);
            samples.push({timeUs, interrupted, image:ctx.getImageData(0, 0, width, height)});
            interrupted = false;
            progress((timeUs - startUs) / 1e6, (limitUs - startUs) / 1e6, samples.length, truncated);
        }
        // Some mobile browsers omit seeked or loadeddata. The readiness poll
        // also handles playback started directly by the user after stalled seeks.
        function tick() {
            if (finished || waiting || !ctx || video.seeking || video.readyState < 2) return;
            if (!manual) return sought();
            try {
                checkSize();
                const now = Math.round(video.currentTime * 1e6);
                if (now >= limitUs) return finish();
                if (now < target || video.paused) return;
                sample(now);
                target = startUs + (Math.floor((now - startUs) / SEEK_STEP_US) + 1) * SEEK_STEP_US;
                if (target >= limitUs) finish();
            } catch (e) { finish(e); }
        }
        function sought() {
            if (finished || waiting || manual || !pending || video.seeking || video.readyState < 2) return;
            try {
                if ((startUs && video.currentTime === 0) || Math.abs(video.currentTime - target/1e6) > .05) return;
                pending = false;
                checkSize();
                sample(target);
                target += SEEK_STEP_US;
                if (target >= limitUs) {
                    finish();
                    return;
                }
                pending = true;
                video.currentTime = target/1e6;
            } catch (e) { finish(e); }
        }
        // The callback can announce the next PTS while the video still paints
        // its predecessor. Keep at most one pending copy and never relabel it
        // with the time at which the canvas was read.
        function copyPending() {
            if (finished || pendingUs === undefined) return;
            const timeUs = pendingUs;
            pendingUs = undefined;
            try {
                checkSize();
                sample(timeUs);
            } catch (e) { finish(e); }
        }
        function playDeck() {
            if (finished || startTimer === undefined) return;
            clearTimeout(startTimer);
            clearTimeout(paintTimer);
            startTimer = undefined;
            try { video.play().catch(stalled); } catch { stalled(); }
        }
        function frame(now, meta) {
            if (finished) return;
            try {
                checkSize();
                const timeUs = Math.round(meta.mediaTime * 1000000);
                if (!Number.isSafeInteger(timeUs) || timeUs < 0 || (remote && timeUs > CLIP_SECONDS * 1000000 + 1000))
                    throw error('Presentation time is outside the supported range.');
                // A seek may present the picture covering the requested instant,
                // with a PTS just before it. Never count this preroll as evidence.
                if (timeUs < startUs && !samples.length) {
                    callback = video.requestVideoFrameCallback(frame);
                    return;
                }
                const previousUs = pendingUs ?? samples.at(-1)?.timeUs;
                if (timeUs < previousUs) throw error('Timestamps run backwards in this clip.');
                // A callback may report a future picture, then return to
                // the actual presentation. Never commit that future PTS.
                const clock = video.currentTime;
                const leadSeconds = meta.mediaTime - clock;
                const ahead = leadSeconds > .025;
                if (provisionalUs !== undefined) {
                    if (timeUs >= provisionalUs || ahead || meta.presentedFrames !== lastPresented + 1)
                        throw unsettledClock();
                    if (corrections.length < 240) corrections.push(provisionalUs);
                    else skipped = true;
                    provisionalUs = undefined;
                }
                // A zoom can report preroll and its first excluded PTS.
                const misses = (!startUs || samples.length) ? meta.presentedFrames - lastPresented - 1 : 0;
                lastPresented = meta.presentedFrames;
                if (misses > 0) callbackMisses += misses;
                // Some callbacks also leap over several frames without a
                // counter gap. Require a large lead and a previous interval.
                const interval = samples.length > 1 ? previousUs - samples.at(-2).timeUs : 0;
                const leap = leadSeconds > .1 && interval > 0 && timeUs - previousUs > 2 * interval;
                const atOrigin = previousUs === 0 && clock < .016 && leadSeconds > .05;
                if ((misses > 0 && ahead) || leap || atOrigin) {
                    // Keep the first pass available if the next notification
                    // corrects this one. A later retry must preserve its pixels.
                    if (pendingUs !== undefined) throw unsettledClock();
                    interrupted = true;
                    provisionalUs = timeUs;
                    callback = video.requestVideoFrameCallback(frame);
                    return;
                }
                if (misses > 0) skipped = interrupted = true;
                if (pendingUs !== undefined) {
                    // A newer callback invalidates any outstanding canvas read.
                    clearTimeout(presentationTimer);
                    pendingUs = undefined;
                    skipped = interrupted = true;
                }
                // End a local preview at the first excluded PTS. Do not copy or retime it.
                if (!remote && timeUs >= endUs) {
                    truncated = true;
                    finish();
                    return;
                }
                // A paused first paint may be presented again on play. Only
                // coalesce that one notification at the same zero timestamp.
                const replay = primedZero && !video.paused && !timeUs && samples.length === 1;
                primedZero = startTimer !== undefined && !timeUs && !samples.length;
                if (startTimer !== undefined && paintTimer === undefined)
                    paintTimer = setTimeout(playDeck, 64);
                if (samples.length && timeUs === samples.at(-1).timeUs) {
                    if (replay) ctx.drawImage(video, 0, 0, width, height);
                    if (!replay || !samePixels(samples[0].image, ctx.getImageData(0, 0, width, height)))
                        skipped = interrupted = true;
                } else {
                    if (remote && samples.length >= SAMPLE_LIMIT) throw error('More than 240 samples. Try a shorter excerpt.');
                    // Only defer short, slow local playback. Never spend more
                    // than a third of the last presentation interval waiting.
                    const speed = video.playbackRate;
                    const budget = !remote && speed < 1 && timeUs > previousUs
                        ? Math.min(50, Math.floor((timeUs - previousUs) / (3000 * speed))) : 0;
                    const lead = leadSeconds * 1000 / speed;
                    const display = (meta.expectedDisplayTime ?? now) - performance.now();
                    const wait = Math.max(lead, display);
                    if (budget && lead > 0 && wait > 0) {
                        pendingUs = timeUs;
                        presentationTimer = setTimeout(copyPending, Math.min(budget, Math.ceil(wait) + 1));
                    } else sample(timeUs);
                }
                callback = video.requestVideoFrameCallback(frame);
            } catch (e) { finish(e); }
        }
        signal.addEventListener('abort', abort, {once:true});
        video.onerror = () => finish(error('The browser could not decode this file. Try H.264 in MP4.'));
        if (segment) {
            video.ondurationchange = video.ontimeupdate = () => {
                if (!finished && (video.currentTime > CLIP_SECONDS + .001 ||
                    (Number.isFinite(video.duration) && video.duration > CLIP_SECONDS + .001)))
                    finish(error('For a URL, choose an excerpt of four seconds or less.'));
            };
        }
        video.onended = () => {
            if (!seek || manual) {
                copyPending();
                finish();
            }
        };
        video.onloadedmetadata = async () => {
            try {
                checkSize();
                aspect = video.videoWidth / video.videoHeight;
                // A different shape can still be inspected on its own grid.
                if (expected && Math.abs(aspect / expected - 1) > .015) expected = undefined;
                // Smaller grids leave room for the whole timeline. Keep the
                // short side at least 32 pixels even for narrow portraits.
                const shape = expected || aspect;
                const estimate = Math.ceil((limitUs-startUs)/1e6 * (seek ? 10 : 60));
                const pixels = Math.max(1024*Math.max(shape,1/shape),
                    Math.min(PREVIEW_PIXELS, DECK_PIXELS / Math.max(1,estimate)));
                [width, height] = grid(shape, pixels);
                capacity = Math.min(OVERVIEW_LIMIT, Math.floor(DECK_PIXELS / (width*height)));
                ctx = canvas(width, height);
                if (waiting) return;
                expectProgress();
                if (seek) {
                    if (manual) {
                        if (target) video.currentTime = target / 1e6;
                        return;
                    }
                    pending = true;
                    video.onloadeddata = video.oncanplay = video.onseeked = sought;
                    if (target || video.currentTime > .05) video.currentTime = target / 1e6;
                    else sought();
                    return;
                }
                // Explicit development opt-in, trusted local AVC controls only.
                // Never feed URLs, seeks, Mac native captures or partially read
                // previews into this path. Keep playback paused until it settles.
                if (preview && !preview.attempted && !remote && !segment && rate === .5) {
                    preview.attempted = true;
                    previewController = new AbortController();
                    expectProgress(17000);
                    const rows = await previewBatch({file,start:startUs,end:limitUs,width,height,capacity,
                        displayWidth:video.videoWidth,displayHeight:video.videoHeight},previewController.signal);
                    if (finished) return;
                    check(signal);
                    checkSize(true);
                    if (rows) {
                        avc = true;
                        samples.push(...rows);
                        finish();
                        return;
                    }
                    // While indexing, a paused element can already have painted
                    // its first picture. Discard it before starting callback capture.
                    return finish(new RetryPlayback());
                }
                try {
                    if (startUs) video.currentTime = startUs / 1e6;
                    video.playbackRate = !remote && limitUs-startUs > 5000000 ? 1 : rate;
                    callback = video.requestVideoFrameCallback(frame);
                    // Short, local clips can present a provisional future PTS
                    // while starting. Let the paused opening picture settle first.
                    // Engines that require play to paint must not wait indefinitely.
                    if (!remote && !startUs && durationUs <= 5000000 && video.paused) {
                        startTimer = setTimeout(playDeck, 150);
                    } else video.play().catch(stalled);
                } catch { stalled(); }
            } catch (e) { finish(e); }
        };
        expectProgress(8000);
        if (seek) poll = setInterval(tick, 40);
        $('decoding').append(video);
        video.src = url;
    });
}
// Keep real timestamps. For an approximate comparison select the closest
// captured picture per 100 ms interval instead of reopening a completed deck.
function sparse(samples, startUs, duration) {
    const buckets = new Map();
    for (const sample of samples) {
        const slot = Math.round((sample.timeUs - startUs) / SEEK_STEP_US);
        const target = startUs + slot * SEEK_STEP_US;
        if (target >= startUs + duration * 1e6) continue;
        const prior = buckets.get(slot);
        if (!prior || Math.abs(sample.timeUs-target) < Math.abs(prior.timeUs-target))
            buckets.set(slot, sample);
    }
    return [...buckets.values()];
}
// The macOS shell grants a file only from its own picker. The page has no
// path-based read API. Browser jobs retain the presentation-clock safeguards.
const desktop = globalThis.webkit?.messageHandlers?.videoBenchCapture;
let refreshMacAnswer;
if (!desktop) {
    $('a').multiple=true;
    $('a').setAttribute('aria-label','Choose files for A, one to six local references');
}
if (desktop) {
    const door=$('pick-a').querySelector('.well span');
    if (door) door.lastChild.textContent=' Choose file';
    $('live-pair').onchange=event=>{
        const input=event.currentTarget, clips=Array.from(input.files);
        const detail=input.arrivalReports || {a:'',b:''};
        input.value='';
        delete input.arrivalReports;
        if (task || clips.length!==2 || clips.some(f=>!f.size)) return;
        // A and B are two independently captured recordings, even if the
        // programs happen to contain exactly the same TS packets.
        setAnalysisLength();
        select('a',[clips[0]]);
        select('b',[clips[1]]);
        window.dispatchEvent(new CustomEvent('studio-arrival-pair',{detail}));
        void run(false,false);
    };
    $('live-both').onchange=event=>{
        const input=event.currentTarget, file=input.files[0];
        input.value='';
        if (!file || task) return;
        select('a',[file]);
        select('b',[file],{automatic:true});
    };
    window.addEventListener('studio-tuner',({detail})=>{
        if (!sides.includes(detail?.side)) return;
        const key=$('tuner-'+detail.side);
        const active=detail.running===true;
        key.classList.toggle('on-air',active);
        $('take-'+detail.side).hidden=active || !deviceInput;
        key.lastChild.textContent=active?(detail.packets?'Live':'Waiting'):'Tuner';
        const label=active?'Live · '+(Number(detail.bitrate)/1e6).toFixed(2)+' Mb/s · '+
            Number(detail.packets)+' packets':'Live tuner';
        key.title=label+' · Deck '+detail.side.toUpperCase();
        key.setAttribute('aria-label',key.title);
    });
}
// The phone shell has a notes-only bridge. Mac keeps one-tap network
// access alongside local MP4 takes. No device is requested on open.
const deviceTakes=new WeakSet();
const deviceInput=!!(window.isSecureContext && window.MediaRecorder?.isTypeSupported &&
    (navigator.mediaDevices?.getUserMedia || navigator.mediaDevices?.getDisplayMedia) &&
    (desktop ? MediaRecorder.isTypeSupported('video/mp4') : !nativeNotes));
for (const side of sides) {
    const tuner=$('tuner-'+side);
    if (deviceInput) {
        const key=desktop?$('take-'+side):tuner;
        // In the browser this key opens the device picker. Only Mac has
        // a separate live network receiver and camera key.
        if (!desktop) {
            key.replaceChildren(...Array.from($('take-'+side).children,n=>n.cloneNode(true)));
            key.lastElementChild.textContent='Capture';
        }
        key.hidden=false;
        key.title=(navigator.mediaDevices.getDisplayMedia ?
            (navigator.mediaDevices.getUserMedia?'Record camera or screen':'Record screen') :
            'Record camera')+' on deck '+side.toUpperCase();
        key.setAttribute('aria-label',key.title);
        key.setAttribute('aria-haspopup','dialog');
        key.setAttribute('aria-controls','camera-picker');
        key.onclick=()=>{
            if (task || key.hidden || key.disabled) return;
            // Reserve a place before asking for camera or screen access.
            if (!desktop && tapeSet.full()) return status(tapeSet.limit,true);
            player.stop();
            const current=deckId[side];
            const previous=!desktop && tapeSet.forSide(side);
            const room=()=>!desktop && (!deckOccupied(side)||previous) &&
                (side!=='b'||!variants.some(v=>!tapeSet.items().some(item=>item.file===v.file))) &&
                tapeSet.items().length+1+Number(!!previous && !tapeSet.find(previous))<=64;
            const available=()=>!task && !key.hidden && !key.disabled && current===deckId[side] && (desktop||room());
            openCamera(side,validSize,file=>{
                if (desktop) acceptedRecordings.add(file);
                else deviceTakes.add(file);
                if (!desktop) {
                    if(previous){
                        const item=tapeSet.add(previous);
                        if(item&&!item.program){
                            const cue=$('start-'+side).value;
                            if(Number.isFinite(Number(cue))&&Number(cue)>=0)captureReturn.set(item,{side,cue});
                        }
                    }
                    tapeSet.add({file,camera:true});
                }
                select(side,[file]);
                queueMicrotask(previewOnLoad);
            },desktop,available,recordingForCandle);
        };
    }
    if (!desktop) continue;
    tuner.hidden=false;
    tuner.onclick=async()=>{
        if (task || tuner.disabled) return;
        player.stop();
        tuner.disabled=true;
        try {
            const ok=await desktop.postMessage({op:'openLiveInput',side});
            if (ok===false) throw Error();
        } catch { status('Could not open the live tuner. Finish the current task and try again.',true); }
        finally { sync(); }
    };
}
// Additional passes belong to one completed local job. Retain only the current
// TS source for a rescan and clear every reading when its deck changes.
const recordings={a:null,b:null}, muxReadings={a:null,b:null};
// Older tapes can contain just the isolated picture stream. Keep its
// verified playback slot and receipt, never present it as the original TS.
const savedVideoOnly=record=>record?.archived?.kind==='selected-video';
// The tape outlives a deck selection. It owns only local source files and
// completed copies. Picker ids are never permissions, scores or device paths.
const transferOwners=new WeakMap();
function releaseTransfer(file){
    const release=transferOwners.get(file);
    if(release){transferOwners.delete(file);release()}
}
// Restore the unmodified local source's last cue once on its own deck after Capture.
const captureReturn=new WeakMap();
// Session-only packages follow their exact tape take, including after reselection.
const localPackages=new WeakMap();
function retainReview(movie,delivery,hls) {
    let original;
    const capture=file=>{ original=file; };
    if (hls) delivery.saveHLS(movie,capture);
    else delivery.saveTS(movie,capture);
    if (delivery.reviewB!==movie || !(original instanceof File) || !original.size || original===movie)
        throw Error('Original unavailable. B is unchanged.');
    localPackages.set(movie,{file:original,zip:hls,note:hls?
        'MP4 review · Download saves the original HEVC HLS ZIP.':
        'MP4 review · Download saves the original HEVC TS.'});
}
function retainSegments(ts,zip) {
    localPackages.set(ts,{file:zip,zip:true,note:'H.264 segment review · Download saves the HLS ZIP.'});
}
const tapeSet=(()=>{
    let items=[], serial=0, version=0;
    function planTS(input,movie) {
        const source=forSide(input), b=forSide('b'), revision=version;
        if(!source || source.file!==movie || source.program || savedB || (deckOccupied('b') && !b) ||
            !room(input,1,'b'))return null;
        const valid=()=>version===revision && same(source,forSide(input)) &&
            (b?same(b,forSide('b')):!deckOccupied('b'));
        return {valid,previous:b?.file??null,replace:!!b,adopt(file){
            if(!valid())throw Error('The working tape changed. Check the file again.');
            commit(input,[file],'b',{program:101,pid:256});
        }};
    }
    const full=()=>items.length>=64;
    const limit='Tape full (64 entries). Remove an unused entry in TapeDeck or save, then clear both decks.';
    const forSide=side=>{
        if (desktop || fromURL[side]) return null;
        const record=recordings[side],file=record?.file ?? localFiles[side];
        if (!(file instanceof File) || !file.size || hlsSegments.has(file)) return null;
        if (record) {
            if (!record.selection || !record.video || record.reviewOnly || savedVideoOnly(record)) return null;
            const {program,pid}=record.selection;
            return {file,program,pid};
        }
        return deviceTakes.has(file)?{file,camera:true}:{file};
    };
    const same=(a,b)=>a && b && a.file===b.file && a.program===b.program && a.pid===b.pid;
    const find=(source,list=items)=>list.find(t=>same(t,source));
    function add(source,role='source',parent=null) {
        if (!source) return;
        const known=find(source);
        if (known) return known;
        if (full()) return;
        const t={...source,role,parent,id:++serial};
        items.push(t);
        version++;
        return t;
    }
    const clipName=t=>t.file.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,128)||'Local file';
    const label=t=>(t.role==='encode'?'Encode ':'Source ')+t.id+
        (t.parent?' ← '+t.parent:'')+(t.program?' · P'+t.program+' PID '+t.pid:'')+
        ' · '+clipName(t)+
        ' · '+(t.file.size/1048576).toFixed(2)+' MiB';
    // A local keep adds the current File to the list synchronously. It
    // neither replaces a deck nor needs the running preview to release it.
    const canKeepLocal=(side,source)=>!!source && !recordings[side]?.loading &&
        (!task || task.analysis || task.automatic || task.openingMovie);
    function paint(locked,opening) {
        if (desktop) return paintSavedTakes(locked || opening);
        for (const side of sides) {
            const select=$('tape-take-'+side), source=forSide(side);
            const current=find(source);
            if (side==='b') {
                const download=$('hls-download-b'), archive=localPackages.get(source?.file);
                download.hidden=!archive;
                download.textContent=archive && !archive.zip?'Download TS':'Download ZIP';
                const id=deckId.b;
                download.onclick=archive?function saveZip(){
                    if (download.onclick===saveZip && deckId.b===id && forSide('b')?.file===source.file &&
                        localPackages.get(source.file)===archive) downloadClip(archive.file,download.parentElement);
                }:null;
            }
            const takeURL=fromURL[side] && files[side] instanceof File && !hlsSegments.has(files[side]) &&
                directClips.has(files[side]);
            const record=$('keep-take-'+side);
            record.hidden=!takeURL;
            record.disabled=locked || opening;
            // A newly loaded file is a deck selection, not a tape member.
            // Keep remains safe during queued playback, switching decks does not.
            const pending=source && !current, canKeep=pending && canKeepLocal(side,source);
            const blocked=locked || opening;
            select.disabled=blocked && !canKeep;
            select.hidden=!items.length && !pending;
            $('takes-'+side).hidden=select.hidden && record.hidden;
            if (select.dataset.version!==String(version)) {
                select.replaceChildren(new Option('On this tape…',''));
                for (const item of items) select.add(new Option(label(item),String(item.id)));
                select.dataset.version=String(version);
            }
            const head=select.options[0], name=pending?clipName(source):'On this tape…';
            if (head.text!==name) head.text=name;
            let action=select.querySelector('option[value="keep"]');
            if (pending) {
                if (!action) {
                    action=new Option('','keep');
                    head.after(action);
                }
                const text='Keep '+name+' in working tape';
                if (action.text!==text) action.text=text;
                action.disabled=!canKeep;
            } else action?.remove();
            for (const option of select.options) if (option!==action) option.disabled=blocked;
            select.value=current?String(current.id):'';
            select.title=current?label(current):pending?name:'Load a source or encode on deck '+side.toUpperCase();
            select.setAttribute('aria-label',(pending?'Keep or load a source':'Load a source or encode')+' on deck '+side.toUpperCase());
            select.onchange=()=>{
                if (select.disabled || select.selectedOptions[0]?.disabled) return sync();
                if (select.value!=='keep') return load(side,Number(select.value));
                select.value='';
                if (pending && same(source,forSide(side))) keep(side);
            };
        }
    }
    // Replacing the B queue clears its selector. Keep its local originals
    // on the working tape only after a successful encode, never on Cancel.
    function queued(output) {
        if (output!=='b') return [];
        const pending=[], prior=forSide('b');
        if (prior && !find(prior)) pending.push(prior);
        for (const {file} of variants) {
            const entry={file};
            if (!find(entry) && !find(entry,pending)) pending.push(entry);
        }
        return pending;
    }
    function room(input,count,output) {
        if (desktop) return true;
        const source=forSide(input), pending=queued(output);
        const needsSource=!savedVideoOnly(recordings[input]) && !find(source) && !find(source,pending);
        return items.length+pending.length+count+(needsSource?1:0)<=64;
    }
    function roomForSources(count) {
        // Saving the tape also includes the active B if it hasn't been kept.
        const b=forSide('b');
        return items.length+count+(b && !find(b)?1:0)<=64;
    }
    function commit(input,outputs,output,program) {
        if (desktop) return;
        const source=add(forSide(input));
        for (const entry of queued(output)) add(entry);
        if (source || savedVideoOnly(recordings[input]))
            for (const file of outputs) add({file,...program},'encode',source?.id ?? null);
    }
    function restore(list) {
        for(const t of items){
            if(!list?.some(u=>u.file===t.file))releaseTransfer(t.file);
        }
        items=list || [];
        serial=Math.max(0,...items.map(t=>t.id));
        version++;
        for (const t of items) if (t.camera) deviceTakes.add(t.file);
    }
    function load(side,id) {
        const item=items.find(t=>t.id===id);
        if (!item || same(item,forSide(side))) return sync();
        if (interruptPreview(()=>load(side,id))) return;
        if (task || desktop) return sync();
        player.stop();
        if (item.program) {
            scanRecording(side,item.file,{manual:true,automatic:true,preferred:item});
            return;
        }
        const slot=side==='b'?variants.findIndex(t=>t.file===item.file):-1;
        if (slot>=0) return void switchVariant(slot,true);
        const restore=captureReturn.get(item);
        if(!restore||restore.side!==side)return select(side,[item.file],{automatic:true});
        select(side,[item.file]);
        if(same(item,forSide(side))){
            captureReturn.delete(item);
            $('start-'+side).value=restore.cue;
            sync();
            previewOnLoad();
        }
    }
    function keep(side) {
        if (desktop) return;
        const source=forSide(side);
        if (fromURL[side]) {
            const remote=files[side];
            if (!directClips.has(remote) || hlsSegments.has(remote)) return;
            // A remote promotion still changes the deck. Never promote a later pick.
            if (interruptPreview(()=>{if (fromURL[side] && files[side]===remote) keep(side);}) || task) return;
            if (full()) return status(limit,true);
            if (!confirm('Keep this complete download as a source? Use only clips you have permission to record. Save the tape to keep it after closing.')) return;
            // No second request. Never promote a playlist excerpt or a network address.
            const file=new File([remote],remote.name,{type:remote.type});
            select(side,[file]);
        } else {
            if (!canKeepLocal(side,source) || find(source)) return;
            if (full()) return status(limit,true);
        }
        const item=add(source || forSide(side));
        sync();
        if (item && !task) status('On this tape · '+label(item)+'. Open TapeDeck to save the set.');
    }
    for (const side of sides) {
        $('keep-take-'+side).onclick=()=>{if (fromURL[side]) keep(side);};
    }
    function list(busy=false) {
        const container=$('tape-members');
        container.replaceChildren();
        $('tape-set').hidden=desktop || !items.length;
        if (desktop || !items.length) return;
        const occupied=sides.map(s=>find(forSide(s)));
        display('tape-count',items.length+' on this tape');
        for (const item of items) {
            const row=document.createElement('li'), text=document.createElement('span');
            const loaded=sides.filter((s,i)=>occupied[i]===item).join(' + ').toUpperCase();
            text.textContent=label(item);
            const button=document.createElement('button');
            button.type='button';
            const paired=variants.some(v=>v.file===item.file);
            button.textContent=loaded?'Deck '+loaded:paired?'B set':'Remove';
            button.disabled=busy || !!loaded || paired;
            button.title=loaded||paired?'Eject or replace the loaded clip first':'Remove from both pickers. Saved tapes and originals stay unchanged.';
            button.onclick=()=>{
                if (button.disabled || !items.includes(item)) return;
                items=items.filter(t=>t!==item);
                if(!items.some(t=>t.file===item.file))releaseTransfer(item.file);
                for (const t of items) if (t.parent===item.id) t.parent=null;
                version++;
                list();
                sync();
                display('tape-message','Removed from this working tape. Saved tapes and original files are unchanged.');
            };
            row.append(text,button);
            container.append(row);
        }
    }
    return {paint,planTS,commit,room,roomForSources,full,limit,list,restore,add,forSide,find,items:()=>items};
})();

const extraOptions=$('options-view');
// Default only the switches the operator has not set in this session.
// A TS preview or stream copy on Mac still represents a recording.
const overrides=new Map();
const queueVmaf=$('auto-vmaf'), tsQueue=$('ts-queue');
for (const key of ['audio','ai','mux','vmaf']) {
    $('auto-'+key).addEventListener('change',()=>{
        overrides.set(key,$('auto-'+key).checked);
        if (key==='vmaf') {
            tsQueue.checked=queueVmaf.checked;
            dismissQuality();
            if (task?.comparing) vmaf.queue(queueVmaf.checked && !queueVmaf.disabled);
            else if (queueVmaf.checked && !queueVmaf.disabled && !task) {
                if (extraRun) extraRun.startScore(true);
                else if (result && !result.reason && scoreFile('a') && scoreFile('b') && !vmaf.summary())
                    void scoreComparison(result);
                else if (!result && previewTimer===undefined && !previewDeferred) queueScannedPair();
            }
        }
    });
}
tsQueue.onchange=()=>{
    queueVmaf.checked=tsQueue.checked;
    queueVmaf.dispatchEvent(new Event('change'));
};
$('ts-quality').onclick=()=>vmaf.open(!!(scoreFile('a') && scoreFile('b')));
// ENC defaults to scoring the new B against the A selected at commit.
// B can itself be the encoder input. Its source ID need not be A's ID.
const recordingReference=new WeakMap();
function rememberRecording(file,sourceId,output) {
    localEncodes.set(file,sourceId);
    if (output==='b' && localFiles.a) recordingReference.set(file,deckId.a);
}
// Only a confirmed native picker grant identifies a program copy on Mac.
// Web program selection owns the local TS files, including single-service inputs.
const nativePrograms={a:null,b:null};
// Only a current native file selection can offer the original transport.
// Keep the complete recording out of the temporary MP4 and the web heap.
const originalTransports=new WeakMap(), originalSizes=new WeakMap();
function programScoringDefault() {
    if (hasLiveInput() || sides.some(s=>fromURL[s] || recordings[s]?.reviewOnly ||
        recordings[s]?.replay || recordings[s]?.archived)) return false;
    return sides.some(s=>desktop ? nativePrograms[s] && nativePrograms[s]===selected[s] : packetOnly[s]);
}
// Two selected TS videos use the file decoder. They never wait for a
// visible video element. Other previews retain their foreground guard.
function programFilePair() {
    return !desktop && sides.every(s=>packetOnly[s] && files[s] && recordings[s]?.video===files[s]);
}
function recordingOptions(live) {
    const program=programScoringDefault();
    const recordedB=savedScorePair() || (!!localFiles.a && recordingReference.get(localFiles.b)===deckId.a);
    const recorded=sides.some(side=>recordings[side]);
    const raw=sides.some(side=>packetOnly[side]);
    const converted=sides.some(side=>isTransportPreview(files[side]));
    const queueBlocked=!canScore() || converted || (raw && !!desktop) || sides.some(side=>scanMode(side)!=='off');
    for (const key of ['ai','audio','mux','vmaf']) {
        const control=$('auto-'+key);
        control.disabled=key==='vmaf'?queueBlocked:live && (key==='audio' || !recorded);
        const on=!control.disabled && (overrides.get(key) ?? (key!=='vmaf' || program || recordedB || !!reelKind()));
        if (on===control.checked) continue;
        control.checked=on;
        if (key==='ai') refreshPatterns();
    }
    tsQueue.disabled=queueBlocked || !!task;
    tsQueue.checked=queueVmaf.checked;
    const label=raw && !desktop?'VMAF after program selection':'VMAF after analysis';
    display('ts-queue-name',label);
    display('queue-label',label);
    const loaded=sides.filter(side=>files[side] || recordings[side]).map(s=>s.toUpperCase()).join(' + ');
    display('input-kind',live?'Live input · Offline checks paused':
        (loaded?'Deck '+loaded+' · ':'')+(recorded?'MPEG-TS recording':'Recording settings'));
    show('ts-offline',recorded && !live);
    const both=!!(scoreFile('a') && scoreFile('b'));
    $('ts-quality').disabled=!!task || queueBlocked;
    display('ts-quality',both?'Run VMAF':'Choose VMAF clips');
    const note=live?'Offline audio and VMAF resume when you load recordings.':
        !canScore()?'For native VMAF, open the downloaded files with Choose file.':
        queueBlocked?'For VMAF, load both progressive originals on the decks without field processing or a converted preview.':
        raw && sides.some(side=>packetOnly[side] && !files[side])?'Select the video to analyze on each tape. The packet graphs still cover every program.':
        program && queueVmaf.checked?'VMAF runs automatically on both full videos. Follow progress above the monitor from any panel.':
        raw?'VMAF reads both selected videos to the end. Multiplex selections contain video only.':
        recordedB?'Recordings to B include VMAF by default. Turn it off to skip the full-file score.':
        reelKind()?'Demo reels include VMAF by default. Turn it off to skip the full-file score.':
        'You can add VMAF during analysis. You can also run it later from the report.';
    display('ts-quality-note',note);
    display('options-note',note);
}

// If requested, score once after both TS sources have a selected video.
let scoredScan=null;
function queueScannedPair() {
    if (desktop || !programScoringDefault() || !queueVmaf.checked ||
        queueVmaf.disabled || task || fromURL.a || fromURL.b || !comparisonFiles() ||
        sides.some(side=>recordings[side] && !muxReadings[side]?.packets) ||
        document.querySelector('dialog[open]:not(#options-view)')) return;
    const pair=localFiles;
    if (scoredScan && scoredScan.a===pair.a && scoredScan.b===pair.b) return;
    scoredScan={...pair};
    void vmaf.runAfterCompare();
}

const setupRequest=$('setup-request'), setupApply=$('setup-apply');
const checkLabels={audio:'Audio',mux:'TS',ai:'Error patterns',vmaf:'VMAF'};
const settingsNames={...checkLabels,preview:'Analyze on load'};
let applyingChecks=false;
for (const [key,name] of Object.entries(settingsNames)) {
    $('auto-'+key).addEventListener('change',e=>{
        if (applyingChecks || !extraOptions.open) return;
        const pending=!!planned;
        forgetPlan();
        setupRequest.value='';
        $('checks-status').textContent=name+(e.target.checked?' on':' off')+' · Updated for this session.'+
            (pending?' Preset preview cleared.':'');
    });
}
let planned=null;
function forgetPlan() {
    planned=null;
    setupApply.disabled=true;
    $('setup-proposal').textContent='';
    setupApply.textContent='Apply settings';
    for (const preset of extraOptions.querySelectorAll('[data-goal]')) preset.setAttribute('aria-pressed','false');
}
function previewChecks() {
    const request=setupRequest.value.trim();
    forgetPlan();
    if (!request) return;
    const output=$('setup-proposal');
    const active=Object.fromEntries(['mux','ai','audio','vmaf'].map(key=>[key,$('auto-'+key).checked]));
    planned=suggestedChecks(request,hasLiveInput(),active);
    if (!planned) {
        output.textContent='Try Everything, Audio sync, Picture quality or TS errors. Only analyzer switches can be changed here.';
        return;
    }
    const parts=[], changes=[];
    for (const [key,label] of Object.entries(checkLabels)) {
        const unavailable=$('auto-'+key).disabled, on=planned.checks[key];
        parts.push(label+(unavailable?' unavailable':on?' on':' off'));
        if (!unavailable && on!==active[key]) changes.push(label+(on?' on':' off'));
    }
    for (const preset of extraOptions.querySelectorAll('[data-goal]')) {
        preset.setAttribute('aria-pressed',String(request===preset.dataset.goal));
    }
    output.textContent=(changes.length?'Will change · '+changes.join(' · ')+'. Preview · ':'Already set · ')+parts.join(' · ')+'.';
    setupApply.disabled=!changes.length;
    setupApply.textContent=changes.length?'Apply '+changes.length+(changes.length===1?' change':' changes'):'No changes needed';
}
setupRequest.oninput=previewChecks;
for(const button of extraOptions.querySelectorAll('[data-goal]')) {
    button.onclick=()=>{
        setupRequest.value=button.dataset.goal;
        previewChecks();
    };
}
extraOptions.addEventListener('close',()=>{
    forgetPlan();setupRequest.value='';
    $('analyzers').open=false;
    updateComposer();
});
setupApply.onclick=()=>{
    if(!planned)return;
    if(task && !task.automatic) {
        $('setup-proposal').textContent='Wait until the current analysis finishes, then apply your changes.';
        return;
    }
    const changed=[];
    applyingChecks=true;
    try {
        for(const key of ['ai','mux','audio','vmaf']) {
            const el=$('auto-'+key);
            if(el.disabled)continue;
            const value=planned.checks[key];
            overrides.set(key,value);
            if (key==='vmaf') dismissQuality();
            if(el.checked===value)continue;
            changed.push(checkLabels[key]+(value?' on':' off'));
            el.checked=value;
            el.dispatchEvent(new Event('change'));
        }
    } finally { applyingChecks=false; }
    forgetPlan();
    setupRequest.value='';
    $('checks-status').textContent=$('setup-proposal').textContent=changed.length?
        'Applied · '+changed.join(' · ')+'.':'No changes needed.';
    $('setup-proposal').scrollIntoView({block:'nearest'});
};
let extraRun=null;
// Generate an evidence-only reading guide. Inputs are measurements, never
// filenames, captions, URLs or arbitrary text from a saved report.
// The report and tape use the same sample map. Hold only numeric observations
// on the shelf. A recalled draft cannot act on a different deck selection.
function tapeReport() {
    const data=result;
    if (data?.encodeOrder) return null;
    return data && {
        format:'groovy-preview/1', samples:data.sequences.map(s=>s.length),
        columns:['A','B','A_us','B_us','distance','preview_rgb_mse'],
        pairs:data.pairs.map(p=>[p.reference,p.candidate,data.sequences[0][p.reference].timeUs,
            data.sequences[1][p.candidate].timeUs,p.distance,p.mse]),
        skipped:data.skipped, partial:data.partial, truncated:data.truncated, seek:data.seek,
        // Preserve unpaired clocks too. Include only capture diagnostics,
        // never labels, URLs, file paths, images or audio in the export.
        sampleTimesUs:data.sequences.map(seq=>seq.map(s=>s.timeUs)),
        identical:data.identical,
        capture:data.metadata?.map(m=>m && ({
            retained:m.retained,presented:m.presented,dropped:m.dropped,callbackMisses:m.callbackMisses,
            clockCorrections:m.clockCorrections,clockRestart:m.clockRestart,countMismatch:m.countMismatch,
            uncertainTail:m.uncertainTail,overview:m.overview,seek:m.seek
        }))
    };
}
let reviewEncoder, deliveryEditor;
const trial=mountTrial({
    $,
    inspect:index=>{if (result && !task) { player.stop(); visit(index); }},
    review:config=>{
        if (!task && (trial.saved || comparisonSnapshot())) reviewEncoder(config);
    },
    save:()=>{if (!task && comparisonSnapshot()) $('show-tapes').click();}
});
function showArchivedTrial(draft) {
    if (!draft) return;
    trial.show(draft,true);
    const drawer=$('trial-drawer');
    drawer.hidden=false;
    drawer.open=true;
    $('tab-report').click();
    drawer.scrollIntoView({block:'nearest'});
}
$('trial-drawer').addEventListener('toggle',()=>{
    if (!$('trial-drawer').open) return;
    if (!trial.saved && $('gi-trial').hidden) explainPreview();
    show('trial-unavailable',$('gi-trial').hidden);
});
function explainPreview() {
    if (!result?.pairs.length) return;
    const prior=trial.snapshot();
    const originalFiles=!!comparisonSnapshot() && !sides.some(k=>fromURL[k] || recordings[k]?.video || isTransportPreview(localFiles[k]));
    const draft=reviewDraft({
        id:crypto.randomUUID?.(),originalFiles,decks:'ab',a:$('start-a').value,
        span:$('span-seconds').value,report:tapeReport()
    },prior?.rates);
    trial.show(draft);
    return draft?.observed?.peak;
}

// Review only the selected gap. Clear its pixels and cancel model work on
// any change of position or source. Nothing is attached to exported tapes.
let visionJob=null;
function clearGapEvidence() {
    if ($('gap-result').hidden && !visionJob) return;
    visionJob?.abort();
    visionJob=null;
    $('gap-grid').width=$('gap-grid').height=1;
    for (const id of ['gap-observed','gap-change','gap-check','gap-hint']) display(id,'');
    show('gap-result',false);
}
$('gap-analyze').onclick=()=>{
    if (!result?.pairs.length || !result.gaps.length || task) return;
    player.stop();
    clearGapEvidence();
    if (!review) setReview(true);
    if (!gapStep)reviewVisit(review.gaps.find(i=>i>review.matched[picturePosition])??review.gaps[0]);
    const evidence=gapEvidence(result,review,$('review-timeline').valueAsNumber-1);
    if(!evidence){ feedback('Choose a gap in Cadence to inspect its neighbors.');return; }
    drawGapSheet($('gap-grid'),evidence);
    display('gap-observed',evidence.observed);
    display('gap-change',evidence.changes);
    display('gap-check','Check next · '+evidence.check);
    show('gap-model',!desktop && !nativeNotes);
    display('gap-hint',desktop || nativeNotes?'These observations use picture and timing measurements. The Apple model receives text only.':
        'Optional. Only this preview grid goes to an installed on-device model. No upload or download.');
    $('gap-model').disabled=false;
    show('gap-result',true);
};
$('gap-model').onclick=async()=>{
    if (!gapStep || $('gap-result').hidden || visionJob) return;
    const controller=visionJob=new AbortController();
    $('gap-model').disabled=true;
    display('gap-hint','Checking for an installed image model…');
    try {
        const hint=await withModelActivity(controller.signal,()=>askGapModel($('gap-grid'),controller.signal));
        if (visionJob===controller)display('gap-hint',hint);
    } finally {
        if(visionJob===controller){visionJob=null;$('gap-model').disabled=false;}
    }
};

const withModelActivity=mountModelActivity($('tab-gsi'));
let guideRevision=0, guideJob=null;
const localService=nativeNotes ? null : mountLocalService($,!!desktop,localChoice(desktop));
const pairedService=mountPairedService($,nativeNoteKey);
const browserModel=mountBrowserModel($,nativeNoteKey);
$('model-routes').hidden=!!(pairedService || localService);
const nativeWriter=!!(desktop || nativeNotes);
let appleReady=false;
// Only the native Apple writer may start automatically. Retain an explicit
// off choice across new analyses, writer switches and device checks.
let appleAuto=true;
function syncAppleSummary() {
    if ($('gi-model').value!=='local' || !nativeWriter) return;
    $('gi-auto-write').checked=appleReady && appleAuto;
    if (!appleReady) stopWriting();
    else if (appleAuto && !$('gi-review').hidden) queueMicrotask(updateOverview);
}
function appleBlocked() {
    return nativeWriter && !appleReady && $('gi-model').value==='local';
}
// A browser cannot probe the system Writing Tools menu. Show its text
// handoff on Apple platforms, independently of native model availability.
const browserWriter=typeof globalThis.LanguageModel?.availability==='function' &&
    typeof globalThis.LanguageModel?.create==='function';
const appleMobile=/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Mac/.test(navigator.platform) && navigator.maxTouchPoints>1);
const candleMobile=appleMobile || navigator.userAgentData?.mobile===true || /Android|Mobile/i.test(navigator.userAgent);
const appleWeb=!nativeWriter && (appleMobile || /Mac/.test(navigator.platform));
if (appleWeb) {
    const menu=$('gi-model');
    const tools=new Option('Apple Intelligence · Writing Tools','writing-tools');
    menu.add(tools,1);
    // Leave Writing Tools opt-in. Reveal the question on a tab tap without opening the keyboard.
    if (appleMobile && !browserWriter) {
        $('apple-idle').textContent='After analysis, ask about your results in Measurements. For a written summary, choose Writing Tools in the Model menu.';
        $('tab-gsi').addEventListener('click',()=>{
            if (menu.value!=='standard') return;
            const field=$('gsi-question'), box=field.getBoundingClientRect();
            if (box.height && (box.top<0 || box.bottom>innerHeight)) field.scrollIntoView({block:'center'});
        });
    }
}
$('apple-idle').hidden=!appleWeb;
const writerOption=$('gi-model').querySelector('option[value="local"]');
if(!nativeWriter && !browserWriter) {
    writerOption.hidden=writerOption.disabled=true;
    if(writerOption.selected)$('gi-model').value='standard';
}
$('gsi-writer').onclick=$('gi-idle-models').onclick=()=>$('model-open').click();
$('report-ask').onclick=()=>{
    $('gi-review').open=true;
    $('tab-gsi').click();
    $('tab-gsi').focus({preventScroll:true});
    $('tab-gsi').scrollIntoView({block:'nearest'});
};
const findingPlan=mountFindingPlan($,goal=>{
    if(task || extraOptions.open) {
        feedback('Finish the current task before editing checks.');
        return;
    }
    $('options-open').click();
    if(!extraOptions.open) return;
    $('analyzers').open=true;
    setupRequest.value=goal;
    previewChecks();
    setupRequest.focus({preventScroll:true});
    setupRequest.scrollIntoView({block:'nearest'});
});
let autoWrite=null, reportRevision=0;
// Links only open measurements belonging to this report.
// Keep destinations local and separate from the model's plain text.
function bindSource(button,ref) {
    const revision=reportRevision;
    button.setAttribute('aria-controls','bay-'+ref.tab);
    button.onclick=()=>{
        if (revision===reportRevision && button.isConnected) openFinding(ref);
    };
}
function linkSources(after,refs) {
    const row=document.createElement('div');
    row.className='gi-sources';
    row.setAttribute('role','group');
    row.setAttribute('aria-label','Check against measurements');
    const heading=document.createElement('span');
    heading.textContent='Check against measurements';
    row.append(heading);
    for (const ref of refs) {
        const button=document.createElement('button');
        button.type='button';
        button.textContent=ref.label;
        bindSource(button,ref);
        row.append(button);
    }
    if (row.childElementCount>1) after.after(row);
}
function stopWriting() {
    if (autoWrite) {
        pauseSections();
        clearTimeout(autoWrite.timer);
        autoWrite.controller.abort();
        autoWrite=null;
    }
    $('reading-progress').hidden=true;
    $('reading-progress').textContent='';
    $('reading-list').querySelectorAll('.reading-note').forEach(node=>node.remove());
    $('gi-written').hidden=true;
    $('gi-written').textContent='';
    refreshWriterButton();
}
// Keep preview and setup available without canceling a question. Yield only
// when capture arms or an encode starts. Preserve readings and the draft.
function pauseLocalWriterForMedia(activity) {
    if (!['local','ollama'].includes($('gi-model').value)) return;
    if (autoWrite?.done) pauseSections();
    else if (autoWrite) stopWriting();
    if (!guideJob) return;
    ++guideRevision;
    guideJob.abort('media-priority');
    $('gi-status').textContent=activity+' took priority. Send again when ready.';
}
function writerName() {
    if ($('gi-model').value==='candle')return 'Candle · Qwen2.5';
    if (['ollama','paired-text'].includes($('gi-model').value)) return $('gi-model').selectedOptions[0].textContent;
    return desktop || nativeNotes?'Apple Intelligence':'the built-in browser model';
}
function writerMode(mode) {
    return mode==='local' || mode==='ollama' || mode==='paired-text';
}
function modelIssue() {
    return $('gi-model').value==='ollama' ? localService?.issue() : '';
}
function promptPreferences() {
    const instructions=$('prompt-instructions').value.trim();
    if(!validGuidance(instructions)) return null;
    const settings={};
    if($('gi-model').value==='ollama') {
        for(const [name,id] of Object.entries({temperature:'temp',top_p:'top',num_predict:'tokens',num_ctx:'context',seed:'seed'})) {
            const control=$('prompt-'+id);
            if (!control.validity.valid)return null;
            if (control.value!=='') settings[name]=Number(control.value);
        }
    }
    return {instructions,settings};
}
// Keep the selected Apple writer across Settings changes. Use measurements
// for this request if the native app currently has no writer available.
function answerMode() {
    return nativeNotes && appleBlocked()?'standard':$('gi-model').value;
}
// Both Ollama routes may send questions only after explicit opt-in.
const ollamaPacketWriter=mode=>mode==='ollama' || mode==='paired-text';
// For an explicit packet question, send only the selected tape's
// counts. An unavailable scan never reaches a writer.
function localPacketReading(question) {
    const mode=$('gi-model').value;
    if ($('prompt-task').value===draftPost) return null;
    if (!ollamaPacketWriter(mode) && (mode!=='local' || (nativeWriter && !nativeNotes))) return null;
    return transportErrorReading(question,muxReadings,focusChoice.value);
}
// Keep the preview and the writer request in sync. The tape's exact counts
// are already on screen, so the writer only needs to suggest a check.
function writerRequest(question,evidence,instructions) {
    if ((nativeNotes || ollamaPacketWriter($('gi-model').value)) && !instructions &&
        question && localPacketReading(question)?.text===evidence)
        instructions='Suggest one check of the packet stream. Use no numbers and do not infer network loss.';
    return reportRequest(question,evidence,instructions);
}
function updatePromptPreview() {
    const mode=$('gi-model').value;
    $('prompt-options').hidden=mode!=='ollama';
    const prefs=promptPreferences();
    const show=writerMode(mode) && $('prompt-settings').open;
    $('prompt-status').textContent=!prefs?'Check your values and remove links, paths and filenames.':
        $('prompt-task').value===draftPost?'Choose Send or Summarize to preview a draft. Nothing is posted.':'';
    if (!show || !prefs) { $('prompt-preview').textContent=''; return; }
    const question=$('gsi-question').value.trim();
    const scope=focusedReading(question);
    const packet=localPacketReading(question);
    if (packet && !packet.field) { $('prompt-preview').textContent=packet.text; return; }
    const request=writerRequest(question,packet?.text || scope?.facts || reportFacts(readings()),prefs.instructions);
    $('prompt-preview').textContent=previewRequest(mode,$('ollama-model').value,
        question,request.evidence,$('gi-style').value,request.instructions,prefs.settings);
}
async function writeReport(question,evidence,event,signal,section=false,onIssue) {
    const prefs=promptPreferences();
    if(!prefs)return null;
    const {evidence:facts,instructions}=writerRequest(question,evidence,section ?
        'Explain just this measured topic in one sentence. Suggest a specific check and why. Do not repeat numbers or assume a cause.' :
        prefs.instructions);
    const {settings}=prefs;
    if (event ? !event.isTrusted : !$('gi-auto-write').checked || question!=='') return null;
    const mode=$('gi-model').value, style=$('gi-style').value;
    // A paired computer must never receive an automatic summary request.
    if (mode==='paired-text') return event ? pairedService?.answer(question,facts,event,signal,style,instructions,onIssue) : null;
    if (mode==='ollama') return localService?.answer(question,facts,event,signal,style,instructions,settings);
    if (mode!=='local' || appleBlocked()) return null;
    // Include the measured values in the native automatic summary.
    // Manual questions and other providers keep their own prompt.
    if (nativeWriter) {
        let guidance=instructions;
        if (!event && !section && !instructions) {
            guidance=facts.startsWith('MPEG-TS ') ?
                'This is a transport stream scan. Start with the deck and what the scan found. Suggest inspecting the program map or continuity counters in the MPEG-TS tab and explain why. Use two sentences. Stay within packet evidence.' :
                'Write two short sentences. Give the main finding with its deck and one measured value and unit when available. Suggest one specific check. Avoid listing all counts, claiming to have watched the recording or inferring a cause.';
        }
        return appleAnswer(question,facts,signal,style,guidance);
    }
    return browserAnswer(question,facts,signal,style,instructions,onIssue);
}
// A checked direct delivery can have a separate playback File. Only the
// exact active pair can request a folder encode from its AV1 original.
function originalForFolderB() {
    const view=localFiles.b;
    if (!view || view!==files.b || !playbackProxy('b')) return null;
    const delivery=av1Deliveries.get(view);
    const original=delivery?.checkedReview && delivery.original;
    return original instanceof File && original!==view ? original : null;
}
function playbackProxy(side) {
    return !!desktop && [localFiles[side],files[side]].some(f=>f?.name?.endsWith(' (AV1 playback).mp4'));
}
function readings() {
    const proxyTapes=result && sides.filter(k=>recordings[k]?.video || isTransportPreview(files[k]) || playbackProxy(k));
    const timing=desk.timingFinding();
    return {result:proxyTapes?.length?{...result,proxy:true,proxyTapes}:result,quality:vmaf.summary(),mux:muxReadings,timing:timing?.text,drift:timing?.reading,
        captions:{a:tapeText.counts('a'),b:tapeText.counts('b')},live:hasLiveInput(),scoring:$('vmaf-strip').hidden?'':$('vmaf-strip').dataset.state};
}
// Export allowlisted measurements, never an application snapshot. In particular,
// file metadata, report IDs, paths, service names and audio samples stay here.
const draftPost='Draft a short A/B post in plain English using only these facts. Separate preview from full file and scores from coverage. Flag missing data. No names or links.';
const analysisTasks=[
    ['Operator handoff','Summarize the measurements for the next operator. Separate confirmed problems from uncertainty. Identify the most useful next check and why.'],
    ['Compression efficiency','Compare whole-file bitrate and matched-picture quality. Explain the cost of size savings, account for coverage and propose one controlled encode experiment.'],
    ['Gaps and cadence','Distinguish preview sampling, rate conversion and unmatched pictures. Identify which evidence could confirm real frame loss.'],
    ['Transport integrity','Review MPEG-TS program and PID counts, continuity, transport errors and packet timing. Separate recording boundaries from network evidence.'],
    ['Audio and sync','Use measured sound levels and A/V timing to distinguish fixed offset from drift. State when there is too little evidence.'],
    ['Quality engineering','Compare VMAF models and coverage. Give a testable hypothesis for the weakest region and explain how to verify it without changing other variables.'],
    ['Draft a post',draftPost],
    ['Clear explanation','Write for someone new to video engineering. Explain the main tradeoff in everyday language, define technical terms and offer one practical check.']
];
function taskPicker(select,field,custom) {
    select.add(new Option(custom,''));
    for (const [title,text] of analysisTasks) select.add(new Option(title,text));
    select.onchange=()=>{
        field.value=select.value;
        field.dispatchEvent(new Event('input'));
        field.focus();
    };
    field.addEventListener('input',()=>{if(select.value!==field.value)select.value='';});
}
function evidenceForReview(detail) {
    const data=readings(), r=data.result, q=data.quality;
    const overview=reportFacts(data);
    if (detail==='short') return overview;
    const full=detail==='all', num=n=>Number.isFinite(n)?n:null;
    const pick=(x,keys)=>Object.fromEntries(keys.filter(k=>Number.isFinite(x?.[k])).map(k=>[k,x[k]]));
    const decks=sides.map((side,i)=>{
        const m=r?.metadata?.[i], track=r?.audioTracks?.[i], stream=data.mux[side];
        const seq=r?.sequences?.[i];
        const report={deck:side.toUpperCase()};
        if (seq?.length) {
            report.video={...pick(m,['bytes','width','height','duration','callbackMisses','clockCorrections']),
                samples:seq.length,firstUs:num(seq[0].timeUs),lastUs:num(seq.at(-1).timeUs)};
            if(full)report.previewTimesUs=seq.map(s=>num(s.timeUs));
        }
        if (track) {
            report.audio=pick(track,['sampleRate','duration','silencePct','correlation','start','bins']);
            report.audio.channels=track.channels.map(c=>({
                peak:Math.max(...c.max,...Array.from(c.min,Math.abs)),maxRms:Math.max(...c.rms),
                ...(full?{rmsByBin:Array.from(c.rms,num)}:{})
            }));
        }
        if (stream?.packets) {
            report.transport=pick(stream,['packets','programs','pids','cc','tei','crc','invalid','tail']);
            report.transport.videoPids=stream.videos.map(v=>pick(v,['program','pid']));
            if (full) report.transport.muxErrorsByBin=stream.errors.map(num);
        }
        return report;
    });
    const metrics={decks};
    if (r?.pairs?.length) {
        metrics.previewPairs=r.pairs.length;
        const pairs=r.pairs, values=pairs.filter(p=>Number.isFinite(p.mse));
        if(values.length){
            const worst=values.reduce((a,b)=>a.mse>=b.mse?a:b);
            metrics.previewMeanRGBMSE=values.reduce((sum,p)=>sum+p.mse,0)/values.length;
            metrics.worstPreviewZeroBased=pick(worst,['reference','candidate','distance','mse']);
        }
        if (full) {
            metrics.previewColumns=['A index from 0','B index from 0','hash distance','RGB MSE'];
            metrics.timeline=pairs.map(p=>[p.reference,p.candidate,p.distance,p.mse].map(num));
        }
    }
    if(q) {
        metrics.vmaf={...pick(q,['count','referenceCount','candidateCount']),workingSize:q.target.map(num),
            means:pick(q.means,['neg','v1','legacy']),hlgSignalOnly:!!q.hlg};
        if(full) metrics.vmaf.timeline=vmaf.measurements();
    }
    return overview+'\n'+JSON.stringify(metrics);
}

function mountReview() {
    const el=key=>$('external-'+key);
    const box=el('review'), question=el('question'), evidence=el('evidence'), detail=el('detail');
    const images=el('images'), frames=el('frames'), confirm=el('confirm'), send=el('send');
    const status=el('status'), check=el('check'), answer=el('answer');
    const draft=el('draft'), editor=el('editor'), transfer=el('transfer');
    const copy=el('copy'), share=el('share'), write=el('write');
    share.hidden=typeof navigator.share!=='function';
    const api=reviewConnection();
    el('direct').hidden=!api;
    taskPicker(el('task'),question,'Custom question');
    let pending=null,model='',pictures=[],measurements='',snapshot='',consent=null;
    let submitted=false;
    // Keep user edits and the clipboard/share payload separate from the
    // measured snapshot. Never present an old completion against a new report.
    let revision=0;
    const manualText=()=>editor.hidden?question.value+'\n\n'+snapshot:draft.value;
    function discard(){
        ++revision;
        draft.value=transfer.textContent='';
        editor.hidden=true;
    }
    function sync(){
        const ready=!!(snapshot.trim() && question.value.trim() && question.value.length<=1000);
        const empty=!ready || (!editor.hidden && !draft.value.trim());
        copy.disabled=share.disabled=el('save').disabled=empty;
        write.disabled=!ready;
        copy.textContent=editor.hidden?'Copy report':'Copy draft';
        share.textContent=editor.hidden?'Share text…':'Share draft…';
        el('save').textContent=editor.hidden?'Save text':'Save draft';
        write.textContent=editor.hidden?'Select for Writing Tools':'Select draft';
        check.disabled=!!pending;
        confirm.disabled=!ready || !model || !!pending || snapshot.length>48000;
        send.disabled=confirm.disabled || !confirm.checked || consent!==question.value;
        el('cancel').hidden=!!pending || !(confirm.checked || (images.checked && !submitted));
        el('stop').hidden=!pending;
        for(const control of [question,detail,images,el('task'),el('refresh')])control.disabled=!!pending;
    }
    function revoke(){
        confirm.checked=false;
        consent=null;
        answer.textContent='';
        status.textContent=model?'Configured locally · '+model+' · OpenAI':'';
        sync();
    }
    function capture(){
        frames.replaceChildren();
        pictures=[];
        if (!images.checked) return;
        const pair=result?.pairs?.[picturePosition];
        const indices=gapStep?.indices ?? (pair?[pair.reference,pair.candidate]:[]);
        indices.forEach((index,i)=>{
            const sample=result?.sequences?.[i]?.[index];
            if (!sample?.image) return;
            const canvas=document.createElement('canvas'), figure=document.createElement('figure');
            canvas.width=sample.image.width;
            canvas.height=sample.image.height;
            canvas.getContext('2d').putImageData(sample.image,0,0);
            const jpeg=canvas.toDataURL('image/jpeg',0.88);
            if(!jpeg.startsWith('data:image/jpeg;base64,') || jpeg.length>1398127)return;
            const label=(i?'B':'A')+' · '+time(sample);
            const caption=document.createElement('figcaption'), save=document.createElement('button');
            save.type='button';
            save.textContent='Save JPEG';
            save.onclick=()=>canvas.toBlob(blob=>{
                if (blob)requestDownload('preview-'+(i?'B':'A')+'.jpg',blob,'image/jpeg');
                else feedback('Could not save this picture.');
            },'image/jpeg',0.88);
            caption.textContent=label;
            figure.append(canvas,caption,save);
            frames.append(figure);
            pictures.push({jpeg,label});
        });
        if(!pictures.length) {
            images.checked=false;
            frames.textContent='Choose a preview pair or a gap picture first.';
        }
    }
    function displaySnapshot(){
        snapshot=measurements;
        if(pictures.length)snapshot+='\nPreview stills in order · '+pictures.map(p=>p.label).join(', ');
        evidence.value=snapshot;
        el('size').textContent=snapshot.length.toLocaleString()+' characters · '+pictures.length+' pictures.'+
            (snapshot.length>48000?' Save the full report or choose fewer measurements for the API.':'');
    }
    function refresh(){
        discard();
        submitted=false;
        revoke();
        capture();
        measurements=evidenceForReview(detail.value);
        displaySnapshot();
        sync();
    }
    // Cancel before submission without touching a separately edited text copy.
    function cancelSelection(){
        confirm.checked=false;
        consent=null;
        if (images.checked) {
            images.checked=false;
            capture();
            displaySnapshot();
        }
        sync();
    }
    el('cancel').onclick=()=>{
        if (pending || el('cancel').hidden) return;
        cancelSelection();
        status.textContent=api?'Selection cleared. Sending requires a new approval.':'Preview pictures cleared.';
        images.focus();
    };
    function clear(){
        discard();
        pending?.abort();
        pending=null;
        model=measurements=snapshot=question.value=evidence.value=el('size').textContent='';
        consent=null;
        pictures=[];
        frames.replaceChildren();
        images.checked=false;
        detail.selectedIndex=0;
        box.open=false;
        revoke();
    }
    function prepareReview(){
        if(snapshot)return;
        question.value=$('gsi-question').value.trim() || analysisTasks[0][1];
        el('task').value=question.value===analysisTasks[0][1]?question.value:'';
        refresh();
    }
    // The toggle event is queued. Fill the fields before a fast first tap.
    box.querySelector('summary').addEventListener('click',()=>{
        if(!box.open)prepareReview();
    });
    box.ontoggle=()=>{
        if (!box.open){cancelSelection();return;}
        prepareReview();
    };
    question.addEventListener('input',()=>{discard();revoke();});
    detail.onchange=images.onchange=el('refresh').onclick=refresh;
    confirm.onchange=event=>{
        consent=event.isTrusted && confirm.checked ? question.value : null;
        sync();
    };
    function selectCopy(message) {
        if(editor.hidden) draft.value=manualText();
        editor.hidden=false;
        ++revision;
        confirm.checked=false;
        consent=null;
        sync();
        draft.scrollIntoView({block:'nearest'});
        draft.focus();
        draft.select();
        draft.setSelectionRange(0,draft.value.length);
        transfer.textContent=message;
    }
    draft.oninput=()=>{
        ++revision;
        transfer.textContent='';
        confirm.checked=false;
        consent=null;
        sync();
    };
    el('original').onclick=()=>{
        discard();
        sync();
        transfer.textContent='Original question and report restored.';
        write.focus();
    };
    // Both APIs require a user gesture. Do not await anything before calling
    // them or send data through a link, fallback server or image attachment.
    write.onclick=copy.onclick=share.onclick=el('save').onclick=async event=>{
        const control=event.currentTarget;
        if(!event.isTrusted || !box.open || $('gi-review').hidden || control.disabled ||
           !snapshot || !question.value.trim()) return;
        if(control===write) return selectCopy('Choose Writing Tools if available, or edit the selected copy here.');
        const text=manualText(), active=++revision;
        if(!text.trim())return;
        if(control===el('save')){
            requestDownload('VideoBench-review.txt',text+'\n','text/plain');
            transfer.textContent='Text download requested. Save any pictures separately.';
            return;
        }
        const sharing=control===share;
        transfer.textContent=sharing?'Opening Share…':'Copying…';
        try {
            if(sharing) await navigator.share({text});
            else await navigator.clipboard.writeText(text);
            if(active===revision) transfer.textContent=sharing?'Share sheet closed.':'Text copied. Paste it into your chat.';
        } catch(error) {
            if(active!==revision)return;
            if(sharing)transfer.textContent=error?.name==='AbortError'?'Sharing canceled.':
                'Could not share this text. Try Copy or save a shorter report.';
            else selectCopy('Clipboard unavailable. Select the text above and use Copy in the selection menu.');
        }
    };
    async function request(event,submit) {
        if (!api || pending || !event.isTrusted || !box.open || $('gi-review').hidden) return;
        sync();
        if (submit && send.disabled) return;
        if (!submit)model='';
        else submitted=true;
        const job=pending=new AbortController();
        const payload=submit?{confirmed:true,question:question.value,evidence:snapshot,images:pictures.map(p=>p.jpeg)}:null;
        revoke();
        status.textContent=submit?'Waiting for '+model+' · OpenAI…':'Reading local configuration…';
        const timer=setTimeout(()=>job.abort(),90000);
        try {
            const reply=submit ? await withModelActivity(job.signal,()=>api(payload,job.signal))
                : await api(payload,job.signal);
            if(pending!==job || job.signal.aborted)return;
            if(reply.error)status.textContent=reply.error;
            else if(!submit) {
                model=reply.available && typeof reply.model==='string'?reply.model:'';
                status.textContent=model?'Configured locally · '+model+' · No report sent.':
                    'No API key configured. Set OPENAI_API_KEY before launching the local app or server. Or save the report for chat.';
            } else if(typeof reply.answer==='string' && reply.answer.trim()) {
                answer.textContent=reply.answer;
                status.textContent='OpenAI · '+model+' · Check this interpretation against the report.';
            } else status.textContent='No answer received. Your measurements are unchanged.';
        } catch {
            if (pending===job)status.textContent=submit?'No response. Check usage before retrying.':'Could not read local settings. You can still save a report.';
        } finally {
            clearTimeout(timer);
            if(pending===job){
                if(job.signal.aborted)status.textContent='Stopped waiting. A submitted request may still be billed.';
                pending=null;
                sync();
            }
        }
    }
    check.onclick=event=>request(event,false);
    send.onclick=event=>request(event,true);
    el('stop').onclick=()=>{
        pending?.abort();
        pending=null;
        status.textContent='Stopped waiting. A submitted request may still be billed.';
        sync();
    };
    clear();
    return clear;
}

// Select an editable copy synchronously in the original tap. Nothing is
// sent to a service and OS edits never become measurements or model input.
function mountWritingTools() {
    const panel=$('apple-tools'), select=$('apple-select'), editor=$('apple-copy');
    const text=$('apple-text'), message=$('apple-status'), copy=$('apple-copy-text');
    let revision=0;
    function reset() {
        ++revision;
        editor.hidden=true;
        text.value=message.textContent='';
        select.setAttribute('aria-expanded','false');
        select.textContent='Select report text';
    }
    function highlight() {
        text.focus();
        text.select();
        text.setSelectionRange(0,text.value.length);
        text.scrollIntoView({block:'nearest'});
    }
    select.onclick=event=>{
        if (!event.isTrusted || panel.hidden || $('gi-review').hidden) return;
        if (editor.hidden) {
            text.value=reportFacts(readings(),{packetBreakdown:appleMobile});
            editor.hidden=false;
            select.setAttribute('aria-expanded','true');
            select.textContent='Select text';
        }
        message.textContent='If Writing Tools is missing, copy this text into Notes and select it there.';
        highlight();
    };
    copy.onclick=async event=>{
        if (!event.isTrusted || editor.hidden) return;
        const active=++revision;
        try {
            await navigator.clipboard.writeText(text.value);
            if (active===revision) message.textContent='Copied. Paste into Notes, select the text and choose Writing Tools.';
        } catch {
            if (active!==revision) return;
            message.textContent='Choose Copy in the selection menu.';
            highlight();
        }
    };
    text.oninput=()=>{++revision;message.textContent='Only this copy has changed. Done closes it without saving.';};
    $('apple-done').onclick=()=>{reset();select.focus();};
    $('apple-chat').onclick=()=>{
        const menu=$('gi-model');
        menu.value='standard';
        menu.dispatchEvent(new Event('change'));
        $('gsi-question').focus();
    };
    return (newReport=false)=>{
        const primary=$('gi-model').value==='writing-tools';
        if (newReport) reset();
        if (primary || newReport) panel.open=primary;
        $('apple-chat').hidden=!primary;
        panel.hidden=!appleWeb || $('gi-review').hidden;
        if (!panel.hidden) {
            const missing=!reportFacts(readings());
            select.disabled=missing;
            $('apple-how').textContent=missing?'No measured text yet. Inspect a tape to create a report.':
                'Tap the selected text and choose Writing Tools → Summarize. The system menu appears on supported devices with Apple Intelligence enabled.';
        }
    };
}
const refreshWritingTools=mountWritingTools();
const clearExternalReview=mountReview();
// Preserve focus and the open state while late analyzers append measurements.
const focusChoice=$('reading-choice');
let focusRows=new Map();
// The optional browser model is separate from the Apple shells.
const candleBrowser=!desktop && !nativeNotes && !globalThis.webkit?.messageHandlers?.videoBenchRecord;
let candleRecording=false;
function recordingForCandle(active) {
    if (active===candleRecording) return;
    candleRecording=active;
    // Invalidate the in-flight suggestion. Releasing the hold never submits a question.
    if (active) {
        pauseLocalWriterForMedia('Capture');
        candleStorage?.cancel();
        candleBridge?.interruptSelection();
        if(nativeModels)nativeModels.refresh();
        if(!candleMac)candleFocus.refresh();
    }
}
const localModal=()=>['encoder-view','camera-picker','copy-review'].some(id=>$(id).open);
const candlePriority=()=>candleRecording || hasLiveInput() || $('camera-picker').open?'capture':
    task || localModal()?'encoding':null;
const candleMac=macRoute({
    desktop,webkit:globalThis.webkit,
    current:()=>({
        report:readings(),revision:reportRevision,field:focusChoice.value,
        selection:$('gi-model').value==='candle'?'mac':null,priority:candlePriority()
    })
});
let candleFocus;
const candleBusy=()=>candleRecording || !!task || hasLiveInput() || (candleBrowser && localModal());
const candleBridge=candleBrowser?webBridge($,modelChanged,candleBusy,candleMobile):null;
candleFocus=candleMac || candleAnswers({
    current:()=>({
        report:readings(),revision:reportRevision,field:focusChoice.value,
        selection:$('gi-model').value==='candle'?webChoice.id:null,
        busy:candleBusy()
    }),
    bridge:candleBridge
});
const candleStorage=candleBrowser?mountCandleStorage($,candleBridge,candleBusy):null;
function modelChanged(){
        candleFocus?.cancel();
        if ($('gi-model').value==='candle') {
            // Selecting a pair or returning from standby never resends a draft
            // or assigns the prior selection's summary request to new files.
            if (candleBrowser) $('gi-auto-write').checked=false;
            stopWriting();
        }
        // A completed suggestion belongs to the selected model files.
        // Leave the packet evidence, question and prior exchanges intact.
        const hint=$('gi-advice').querySelector('[data-candle-hint]');
        if (!hint) return;
        hint.remove();
        $('gi-from').textContent='Measurements';
        $('gi-status').textContent='Model files changed. Send again for a new interpretation.';
}
const nativeModels=mountNativeModels($,candleMac,
    !desktop && nativeNotes && globalThis.webkit?.messageHandlers?.videoBenchCandleStorage,
    candlePriority,modelChanged);
if(nativeModels){
    refreshMacAnswer=nativeModels.refresh;
    window.addEventListener('pagehide',nativeModels.close);
}
if(candleBrowser || nativeModels){
    const priority=new MutationObserver(()=>{
        if (localModal()) {
            candleStorage?.cancel();
            candleBridge?.interruptSelection();
        }
        if(nativeModels)nativeModels.refresh();
        if(!candleMac)candleFocus.refresh();
    });
    for(const id of ['encoder-view','camera-picker','copy-review'])
        priority.observe($(id),{attributeFilter:['open']});
    if (candleMac || (candleBrowser && !candleBridge?.storageOnly && (!appleMobile || candleStorage))) $('gi-model').add(new Option(candleMac?'Candle · local Mac':webChoice.label,'candle'));
}
// Showing the analyzer reading does not complete a local suggestion.
let candleDraftPending=false;
let packetAnswerFocus=null;
async function askCandle(revision,signal,question) {
    if(autoWrite && !autoWrite.done)stopWriting();
    const selected=focusChoice.value, source=reportRevision;
    // Never replay the previous draft or its readings after a tape change.
    function fallback(reason) {
        if(revision!==guideRevision)return;
        const same=source===reportRevision && selected===focusChoice.value;
        const text=same?candleContext(readings(),selected,question)?.text:'';
        showAnswer({state:same?'unavailable':'stale',text:text || '',
            message:same?reason:'The report or selection changed. Ask again.'});
    }
    function showAnswer(answer) {
        if(revision!==guideRevision)return;
        candleDraftPending=!['ready','scan','measured'].includes(answer.state);
        $('gi-cancel').hidden=answer.state!=='pending';
        $('gi-status').textContent=answer.state==='busy'
            ? 'Recording or encoding took priority. Send again when ready.' : answer.message;
        $('gi-from').textContent=answer.generated?'Measurements and local Candle interpretation':answer.state==='scan'?'Measurements · check from the packet scan'
            : answer.state==='ready'?'Measurements · suggested check from Qwen2.5 via Candle':'Measurements';
        const advice=$('gi-advice');
        advice.textContent=answer.text;
        if (answer.suggestion) {
            const hint=document.createElement('span');
            if (answer.state==='ready') hint.dataset.candleHint='';
            hint.textContent=answer.generated?(candleMac?'Local model answer · ':'Candle · ')+answer.suggestion:' '+answer.suggestion;
            if(answer.generated){hint.style.display='block';hint.prepend(' ');}
            advice.append(hint);
        }
        $('gi-advice').hidden=!answer.text;
        $('gi-notes').replaceChildren();
    }
    const stop=()=>candleFocus.cancel();
    signal.addEventListener('abort',stop,{once:true});
    try {
        const {initial,settled}=candleFocus.ask(question);
        showAnswer(initial);
        const answer=await withModelActivity(signal,()=>settled);
        if(signal.aborted)return fallback('Local answer canceled.');
        if(!answer)throw new Error('No Candle response');
        showAnswer(answer);
    } catch {
        fallback(signal.aborted?'Local answer canceled.':'Candle could not finish on this device. Try again or choose Measurements.');
    } finally {signal.removeEventListener('abort',stop)}
}

function focusedReading(question) {
    const row=focusRows.get(focusChoice.value);
    return row && !$('reading-focus').hidden?{row,...fieldQuestion(row,question)}:null;
}
function focusVisibility() {
    $('reading-focus').hidden=!focusRows.size || ['writing-tools','tinybert','paired'].includes($('gi-model').value);
}
focusChoice.onchange=()=>{
    candleFocus.refresh();
    if (packetAnswerFocus!==null && packetAnswerFocus!==focusChoice.value) {
        packetAnswerFocus=null;
        if (!guideJob && !candleDraftPending) rememberAnswer();
        $('gi-history-toggle').hidden=!$('gi-history').childElementCount;
        $('gi-answer').hidden=true;
        for (const id of ['gi-advice','gi-status','gi-prompt','gi-from']) $(id).textContent='';
        clearGuideEvidence();
    }
    updatePromptPreview();
    updateComposer();
};
$('save-readings').onclick=()=>{
    const rows=measurementRows(readings()).map(({source,...record})=>record);
    if (rows.length) requestDownload('VideoBench-measurements.json',JSON.stringify({
        schema:'videobench.measurements.v1',rows
    },null,2),'application/json');
};
function renderReadings(data) {
    const list=$('reading-list'), rows=data?measurementRows(data):[];
    const previousFocus=focusChoice.value;
    const keys=rows.map(row=>row.id);
    if (keys.join()!==[...focusRows.keys()].join()) {
        focusChoice.replaceChildren(new Option('Whole report',''),...rows.map(row=>new Option(row.label,row.id)));
        if (keys.includes(previousFocus)) focusChoice.value=previousFocus;
    }
    focusRows=new Map(rows.map(row=>[row.id,row]));
    focusVisibility();
    $('reading-details').hidden=!rows.length;
    const previous=new Map(Array.from(list.children,node=>[node.dataset.reading,node]));
    for (const row of rows) {
        let node=previous.get(row.id);
        if (!node) {
            node=document.createElement('article');
            node.dataset.reading=row.id;
            const open=document.createElement('button');
            open.type='button';
            const ask=document.createElement('button');
            ask.type='button';
            ask.className='reading-ask';
            ask.setAttribute('aria-label','Ask about '+row.label);
            ask.textContent='Ask';
            ask.onclick=()=>{
                $('report-ask').click();
                if ($('reading-focus').hidden) {
                    feedback('Choose Measurements or a writer for questions about one reading.');
                    $('gi-model').focus();return;
                }
                if (guideJob) {feedback('Wait for the current answer or cancel it.');return;}
                focusChoice.value=row.id;
                focusChoice.onchange();
                $('gsi-question').focus();
            };
            node.append(open,document.createElement('p'),ask);
            list.append(node);
        }
        previous.delete(row.id);
        const button=node.firstElementChild;
        const label=row.label+' · '+describeReading(row)+' ↗';
        if (button.textContent!==label) button.textContent=label;
        bindSource(button,row.source);
        const text=row.scope+' · '+row.explanation;
        if (node.children[1].textContent!==text) node.children[1].textContent=text;
    }
    previous.forEach(node=>node.remove());
}
function refreshWriterButton() {
    const key=$('report-writer');
    const candle=candleBrowser && $('gi-model').value==='candle';
    key.hidden=$('gi-overview').hidden || appleBlocked() || (candle
        ? !candleBridge.hasPair()
        : !['local','ollama'].includes($('gi-model').value)) ||
        $('prompt-task').value===draftPost || hasLiveInput();
    const apple=nativeWriter && $('gi-model').value==='local';
    // Device availability can finish after an operator selects another
    // writer. Only show the Apple notice for the corresponding choice.
    if (nativeWriter || appleWeb) $('apple-idle').hidden=!['standard','local'].includes($('gi-model').value);
    const status=$('report-apple-status');
    status.hidden=!nativeWriter || appleReady || $('gi-overview').hidden || hasLiveInput() ||
        !['standard','local'].includes($('gi-model').value);
    if (!status.hidden) status.textContent=$('apple-model-status').textContent+' Showing measurements only.';
    $('report-apple-option').hidden=!apple || key.hidden;
    $('report-auto-apple').checked=apple && $('gi-auto-write').checked;
    // The switch is the only enable action on Apple. Keep refresh and stop.
    if (apple && !$('gi-auto-write').checked) key.hidden=true;
    key.disabled=!!extraRun || !!guideJob;
    key.textContent=autoWrite?.queue?'Stop explanations':autoWrite && !autoWrite.done?'Stop summary':
        $('gi-auto-write').checked?'Refresh summary':'Enable auto-summary';
    key.title=candle?'Summarize your current measurements locally. Ask about individual readings in LLM AI.':'Summarize on this device with '+writerName()+'. Open What changed? for explanations by topic. Turn off Auto-summary in LLM AI to stop.';
}
$('report-writer').onclick=event=>{
    if (!event.isTrusted) return;
    const stop=autoWrite && (!autoWrite.done || autoWrite.queue);
    stopWriting();
    $('gi-auto-write').checked=!stop;
    $('gi-auto-write').dispatchEvent(new Event('change'));
};
// Run only while the operator has requested the breakdown. Closing it
// cancels its queue but leaves the report summary and finished notes intact.
function explainSections(job) {
    const progress=$('reading-progress');
    if (!job || autoWrite!==job || !job.done || !job.summary || job.queue ||
        !$('reading-details').open || guideJob || !$('gi-auto-write').checked || hasLiveInput()) return;
    const pending=job.sections.filter(item=>!job.attempted.has(item.id));
    if (!pending.length) return;
    const controller=job.queue=new AbortController();
    const current=()=>autoWrite===job && job.result===result && job.queue===controller &&
        !controller.signal.aborted && $('reading-details').open && !guideJob;
    const total=job.sections.length;
    progress.hidden=false;
    const finish=()=>{
        if (job.queue!==controller) return;
        job.queue=null;
        progress.textContent=job.written+' of '+total+' topics explained by '+job.name+
            (job.written<total?' · The other topics show measurements only.':'');
        refreshWriterButton();
    };
    refreshWriterButton();
    withModelActivity(controller.signal,async()=>{
        for (const item of pending) {
            if (!current()) return;
            progress.textContent='Explaining '+item.title.toLowerCase()+' · '+(job.attempted.size+1)+' of '+total+'…';
            const answer=await writeReport('',item.evidence,null,controller.signal,true);
            if (!current()) return;
            job.attempted.add(item.id);
            const row=Array.from($('reading-list').children).find(el=>el.dataset.reading===item.id);
            if (!row) continue;
            localService?.displayed(controller.signal,!!answer && answer.length<=420);
            if (!answer || answer.length>420) continue;
            const note=document.createElement('div');
            note.className='reading-note';
            const label=document.createElement('b');
            label.textContent='AI · '+item.title;
            note.append(label,document.createTextNode(answer));
            row.append(note);
            job.written++;
        }
    }).then(finish,finish);
}
function pauseSections() {
    const controller=autoWrite?.queue;
    if (!controller) return;
    autoWrite.queue=null;
    controller.abort();
    $('reading-progress').hidden=true;
    refreshWriterButton();
}
$('reading-details').addEventListener('toggle',()=>{
    if ($('reading-details').open) explainSections(autoWrite);
    else pauseSections();
});
// The measured summary owns one set of links, even while a writer is
// stopped or unavailable. Keep keyboard focus when the readings repaint.
let overviewLinks;
function linkOverview(overview,data) {
    const refs=[];
    for (const ref of data?reportSources(data):[]) {
        if (ref.tab==='ts') {
            const scan=focusRows.get('transport.'+ref.side);
            // A partial final packet is separate from an error in a complete packet.
            if (ref.kind==='mux' && scan?.source.kind==='tail') continue;
            if (ref.kind==='tail' || scan?.value)
                ref.label='Deck '+ref.side.toUpperCase()+(ref.kind==='tail'?' · Inspect recording end':' · Inspect peak section');
        }
        refs.push(ref);
    }
    const signature=JSON.stringify([reportRevision,refs]);
    if (signature===overviewLinks) return;
    overviewLinks=signature;
    $('gi-overview').querySelector('.gi-sources')?.remove();
    if (refs.length) linkSources(overview,refs);
}
// The packet report can arrive before the automatic picture preview. Do
// not start a second model run when that preview resets the same report.
// Only the current job can resume, including when Play cancels the timer.
function resumeSummaryAfterPreview() {
    const resume=autoWrite?.afterPreview;
    if (!resume) return;
    autoWrite.afterPreview=null;
    queueMicrotask(resume);
}
function updateOverview() {
    updatePromptPreview();
    const data=readings();
    display('report-drift',data.timing?'Relative A/V drift estimate · '+data.timing:'');
    show('report-drift',!!data.timing);
    const text=$('gi-review').hidden?'':reportOverview(data);
    $('gi-overview').hidden=!text;
    const overview=$('gi-facts');
    overview.textContent=text;
    renderReadings(text?data:null);
    linkOverview(overview,text?data:null);
    refreshWriterButton();
    if (candleBrowser && $('gi-model').value==='candle') {
        if (!text || !$('gi-auto-write').checked || hasLiveInput() || extraRun ||
            !candleBridge.hasPair()) return stopWriting();
        if(guideJob)return;
        const evidence=reportOverview(data,{packetBreakdown:true});
        const signature=JSON.stringify([reportRevision,measurementRows(data).map(r=>[r.id,r.value,r.coverage]),reportFacts(data),evidence]);
        if(autoWrite?.signature===signature && autoWrite.result===result)return;
        stopWriting();
        const job=autoWrite={controller:new AbortController(),facts:reportFacts(data),result,sections:[],attempted:new Set(),signature};
        refreshWriterButton();
        const summarize=async()=>{
            if (autoWrite!==job) return;
            if (previewTimer!==undefined || (task?.automatic && task.analysis)) {
                job.afterPreview=summarize;
                return;
            }
            if (guideJob || localModal() || task || candleRecording) return stopWriting();
            const note=$('gi-written');
            note.hidden=false;
            const measured=reason=>'Measurements · '+evidence+' '+reason;
            note.textContent=measured('Candle is summarizing the report locally…');
            const cancel=()=>candleFocus.cancel();
            const signal=job.controller.signal;
            signal.addEventListener('abort',cancel,{once:true});
            try{
                const answer=await withModelActivity(signal,()=>candleFocus.ask('',true).settled);
                if(autoWrite!==job || signal.aborted || job.result!==result)return;
                job.done=true;
                if(answer.generated)job.summary='Candle · Local interpretation · '+answer.suggestion;
                note.textContent=job.summary || (answer.state==='stale'?answer.message:measured(answer.message));
            }catch{
                if(autoWrite!==job || signal.aborted || job.result!==result)return;
                job.done=true;
                note.textContent=measured('Candle could not finish the summary. Try again or choose Measurements.');
            }finally{signal.removeEventListener('abort',cancel);refreshWriterButton();}
        };
        job.timer=setTimeout(summarize,550);
        return;
    }
    if (!text || appleBlocked() || !['ollama','local'].includes($('gi-model').value) ||
        !$('gi-auto-write').checked || $('prompt-task').value===draftPost || extraRun || hasLiveInput()) return stopWriting();
    const facts=reportFacts(data);
    const sections=reportSections([...focusRows.values()]);
    const signature=JSON.stringify(sections);
    if (autoWrite?.result===result && autoWrite?.facts===facts && autoWrite.signature===signature) return;
    stopWriting();
    // Packet section positions are chart links. A writer can mistake their
    // indices for packet counts. Keep them in the report and out of the brief.
    const brief=nativeWriter && $('gi-model').value==='local' ? reportFacts(data,{packetLinks:false}) : facts;
    const job=autoWrite={controller:new AbortController(),facts,result,sections,signature,
        written:0,attempted:new Set(),name:writerName()};
    refreshWriterButton();
    job.timer=setTimeout(async()=>{
        if (autoWrite!==job) return;
        if (guideJob) {autoWrite=null;refreshWriterButton();return;}
        const note=$('gi-written');
        note.hidden=false;
        const name=writerName(), style=$('gi-style').selectedOptions[0].textContent;
        note.textContent='Writing a summary with '+name+'…';
        const answer=await withModelActivity(job.controller.signal,
            ()=>writeReport('',brief,null,job.controller.signal,false,message=>{job.issue=message;})).catch(()=>null);
        if (autoWrite!==job || job.result!==result || job.controller.signal.aborted) return;
        job.done=true;
        localService?.displayed(job.controller.signal,!!answer);
        refreshWriterButton();
        const lead=reportOverview(data);
        const mixed=lead && answer?.startsWith(lead+' ');
        note.textContent=answer?(mixed?'Interpretation by ':'Written by ')+name+' · '+style+' · '+
            (mixed?answer.slice(lead.length+1):answer):
            (job.issue || 'No usable summary from '+name+'. '+(modelIssue() || 'Check Models.'))+' The measured results are above.';
        if (answer) {
            job.summary=note.textContent;
            explainSections(job);
        }
    },500);
}
// This panel keeps only the latest exchanges in the current page. Each
// model request still contains just one question and the measured report.
function clearGuideEvidence() {
    // Links, sample indices and suggested checks belong to a specific run.
    $('gi-turns').querySelectorAll('.gi-sources').forEach(row=>row.remove());
    $('gi-references').querySelector('.gi-sources')?.remove();
    $('gi-evidence').hidden=true;
    $('gi-notes').replaceChildren();
    findingPlan.clear();
}
function resetChat() {
    packetAnswerFocus=null;
    candleDraftPending=false;
    clearGuideEvidence();
    $('gi-answer').hidden=$('gi-previous').hidden=$('gi-history').hidden=true;
    $('gi-history').replaceChildren();
    $('gi-updated').hidden=true;
    $('gi-history-toggle').setAttribute('aria-expanded','false');
    for (const id of ['gi-advice','gi-status','gi-prompt','gi-from']) $(id).textContent='';
}
// A measurement can disappear temporarily during reanalysis. Keep the
// conversation only while both source identities and program choices match.
// Filenames, timestamps and equal readings cannot establish that identity.
let answerFacts=null, guideInputs=null;
function refreshGuide(newReport=false) {
    const unavailable=!trial.saved && !result && !sides.some(s=>muxReadings[s]?.packets) && $('report-quality').hidden;
    const inputs=sides.map(s=>localFiles[s] || recordings[s]?.file || files[s]);
    const changed=!guideInputs || sides.some((s,i)=>guideInputs.files[i]!==inputs[i] || guideInputs.ids[s]!==deckId[s]);
    if (changed) guideInputs={files:inputs,ids:{...deckId}};
    const reset=changed || newReport || unavailable;
    if (changed) focusChoice.value='';
    if (reset) {
        clearExternalReview();
        ++reportRevision;
        candleFocus.refresh();
        stopWriting();
    } else {
        // A scan can correct individual counts without replacing the tape or changing their sum.
        candleMac?.refresh();
    }
    if (changed || (reset && !inputs.some(Boolean))) {
        ++guideRevision;
        guideJob?.abort();
        resetChat();
        answerFacts=null;
        $('gsi-question').value='';
    } else {
        if (reset) clearGuideEvidence();
        if (answerFacts!==null && !unavailable) $('gi-updated').hidden=answerFacts===reportFacts(readings());
    }
    $('gi-review').hidden=unavailable;
    refreshWritingTools(reset);
    if (!unavailable) localService?.cancelTest();
    guideIdle();
    updateComposer();
    queueMicrotask(updateOverview);
}
function rememberAnswer() {
    if ($('gi-answer').hidden || $('gi-advice').hidden) return;
    const history=$('gi-history'), turn=document.createElement('article');
    for (const id of ['gi-prompt','gi-from','gi-advice','gi-status']) {
        const line=document.createElement(id==='gi-from'?'b':'p');
        line.textContent=$(id).textContent;
        turn.append(line);
    }
    const sources=$('gi-references').querySelector('.gi-sources');
    if (sources) turn.lastElementChild.before(sources);
    history.append(turn);
    if (history.childElementCount>5) history.firstElementChild.remove();
    // Keep a long conversation from pushing the latest result down the page.
    history.hidden=true;
    $('gi-history-toggle').textContent='Earlier answers ('+history.childElementCount+')';
    $('gi-history-toggle').setAttribute('aria-expanded','false');
}
$('gi-history-toggle').onclick=()=>{
    const h=$('gi-history');
    h.hidden=!h.hidden;
    $('gi-history-toggle').setAttribute('aria-expanded',String(!h.hidden));
};
$('gi-clear').onclick=()=>{
    resetChat();
    focusChoice.value='';
    answerFacts=null;
    $('gsi-question').value='';
    updateComposer();
    ($('gsi-focus').hidden?$('gi-read'):$('gsi-question')).focus();
};
// These fixed notes and their links stay available separately from generated text.
const guideAdvice={
    noPairs:'The previews have no confirmed match. Check that the two clips cover the same scene.',
    gap:'An unpaired preview can come from sampling. Check the pictures on both sides before concluding a frame is missing.',
    aligned:'The sampled pictures line up. Compare fine detail on the two decks.',
    audio:'Compare sound timing near the beginning and end. A changing offset can indicate drift.',
    muxClear:'The scan counted no transport errors. Check PCR spacing if a clock was recorded.',
    muxError:'Inspect the flagged packets and their PIDs to find which streams may be affected.',
    tail:'Extra bytes follow the last complete packet. Check where the capture stopped.',
    quality:'The VMAF score summarizes matched pictures. Inspect the lowest score for a visible difference.',
    qualityGap:'VMAF leaves out unpaired pictures. Review coverage before comparing scores.'
};
// Keep the action with its measurement even when the model changes the
// order. A report can point to a window without asserting the cause.
function openFinding({tab,side,kind,pair,anchor,samplePeakDb}) {
    if (task) { feedback('Finish the current scan before opening a finding.');return; }
    if (tab==='report' && !anchor) {
        $('tab-report').click();
        $('gap-analyze').click();
        if (!$('gap-result').hidden) $('gap-result').scrollIntoView({block:'nearest'});
        return;
    }
    const target=$('tab-'+tab);
    target.click();
    if (tab==='audio' && Number.isFinite(samplePeakDb)) {
        target.focus({preventScroll:true});
        if (viewer.openAt(sides.indexOf(side),samplePeakDb)) return;
    }
    let focus=target;
    if (anchor) {
        focus=$(anchor) || target;
        if (anchor==='gap-label') $('gap-info').open=true;
        if (!focus.hasAttribute('tabindex') && focus.tabIndex<0) focus.tabIndex=-1;
    } else if (tab==='ts' && kind==='captions') {
        $('ts-tab-captions').click();
        $('tape-text').open=true;
        focus=$('text-service-'+side).hidden?$('tape-text').querySelector('summary'):$('text-service-'+side);
    } else if (tab==='ts') {
        focus=meter.inspect(side,kind) || target;
        $(focus===$('ts-meter-note')?'ts-tab-overview':kind==='arrival'?'ts-tab-iat':'ts-tab-pids').click();
    }
    else if (pair!=null && result?.pairs[pair]) {
        player.stop();
        visit(pair);
        if (tab==='sync') focus=desk.timingFinding()?.action || target;
    }
    focus.focus({preventScroll:true});
    focus.scrollIntoView({block:'nearest'});
}
// Keep a local answer visible while the writer works. Switching writers
// invalidates the pending reply without sending the question again.
function showMeasurements(text,label='Measured answer') {
    $('gi-from').textContent=label;
    $('gi-advice').textContent=text;
    $('gi-advice').hidden=false;
}
// Use the same checked packet counts and byte positions in both question modes.
function transportNotes(side) {
    const d=muxReadings[side], scan=packetScan(d);
    if (!scan) return [];
    const notes=[], {errors,tail}=scan, deck='Deck '+side.toUpperCase();
    // Unknown counts must not turn into an all-clear experiment.
    if (errors!==null) {
        const lead=deck+' · '+d.packets.toLocaleString()+(d.packets===1?' packet. ':' packets. ');
        const event=errors && meter.finding(side,'mux');
        const note=errors?errors+(errors===1?' mux error. ':' mux errors. ')+(event?
            'Peak section '+(event.bin+1)+' of '+d.errors.length+'. '+event.text:'Inspect the affected PIDs.')+
            ' A recording alone cannot prove network loss.':
            'No mux errors counted. '+(receiverSummary(side) || 'File timestamps cannot measure network arrivals.');
        notes.push({kind:'mux',text:lead+note});
    }
    if (tail) notes.push({kind:'tail',text:deck+' ends with '+tail+(tail===1?' extra byte. ':' extra bytes. ')+
        (meter.finding(side,'tail')?.text || 'Check the end of the recording.')});
    return notes;
}
// Focus narrows the evidence and remains visible for follow-ups. No chat
// transcript is replayed. A change of source invalidates the original request.
async function explainField(scope,event,rev,signal,question) {
    const {row,facts,missing}=scope;
    const status=$('gi-status'),mode=answerMode(),revision=reportRevision;
    const write=writerMode(mode) && !missing;
    const source=write?writerName().replace(/^Write with (.+) · paired$/,'Paired Ollama · $1'):'';
    let interpretation=null, issue='';
    if (write) {
        showMeasurements(facts,row.label+' · Measurements');
        $('gi-cancel').hidden=false;
        $('gi-read').hidden=true;
        status.textContent='Asking '+source+' about '+row.label+'…';
        interpretation=await withModelActivity(signal,()=>writeReport(question,facts,event,signal,false,message=>{issue=message;})).catch(()=>null);
    }
    if (rev!==guideRevision) return;
    if (reportRevision!==revision || focusedReading(question)?.facts!==facts) {
        $('gi-advice').hidden=true;
        status.textContent='The reading changed. Ask again for current measurements.';
        return;
    }
    if (signal.aborted) {
        status.textContent='Question canceled. Showing the measurement.';
        return;
    }
    // The application owns the numbers. A writer may suggest a visual or
    // listening check, never replace or relabel a value in a focused answer.
    const usable=interpretation && !/[0-9]|https?:|(?:caused by|proves?|certainly|definitely|guarantees?)\b/i.test(interpretation);
    $('gi-from').textContent=row.label+' · '+(usable?source:'Measurements');
    $('gi-advice').textContent=missing || facts+(usable?' '+interpretation:'');
    localService?.displayed(signal,!!usable);
    $('gi-advice').hidden=false;
    status.textContent=missing?'No model request was sent.':usable?'Check the suggestion against the measurement.':
        write?(issue || 'Showing the measurement. No verified suggestion from '+source+'.'):'Ask a follow-up or change Focus.';
    const notes=$('gi-notes');
    const open=document.createElement('button'), li=document.createElement('li');
    open.type='button';open.textContent='Inspect '+row.label+' ↗';
    open.onclick=()=>{if (revision===reportRevision) openFinding(row.source);};
    li.append(open);notes.replaceChildren(li);
    $('gi-evidence').hidden=false;
    $('gi-references').open=true;
    $('gi-reference-label').textContent='Source';
    if (!missing && row.id.startsWith('transport.')) {
        const note=transportNotes(row.source.side).find(n=>n.kind===row.source.kind);
        if (note) findingPlan.show([note.text]);
    }
}
async function explainReadings(event,rev,signal,question) {
    const mode=answerMode();
    const direct=['standard','candle'].includes(mode) &&
        transportErrorAnswer(question,muxReadings,focusChoice.value);
    // A general Candle question also shows the current field's measurements,
    // including when recording or encoding interrupts the suggestion.
    const usingCandle=$('gi-model').value==='candle';
    const packet=localPacketReading(question);
    packetAnswerFocus=(direct || usingCandle || packet)?focusChoice.value:null;
    if (usingCandle) return askCandle(rev,signal,question);
    if (direct || (packet && !packet.field)) {
        $('gi-notes').replaceChildren();
        showMeasurements(direct || packet.text);
        $('gi-status').textContent='MPEG-TS measurements only. No model request was sent.';
        return;
    }
    const scope=focusedReading(question);
    if (scope && !packet) return explainField(scope,event,rev,signal,question);
    const revision=reportRevision;
    const items=[], links=[];
    const add=(tab,text,action)=>{items.push(text);links.push({tab,...action});};
    const q=vmaf.summary();
    const peakPicture=explainPreview();
    if (result) {
        const [a,b]=result.sequences, paired=result.pairs.length;
        if (a.length && b.length && !result.reason) {
            if (!paired) add('cadence','No matching pictures were accepted. Inspect each deck separately before interpreting quality.');
            else if(result.gaps.length) add('report',paired+' preview pairs · '+result.gaps.length+
                (result.gaps.length===1?' unpaired range.':' unpaired ranges.')+' Choose Inspect gap pictures to check an unpaired preview against its neighbors.');
            else add('picture','All '+paired+' preview pairs lined up. '+(peakPicture?
                'Inspect pair '+(peakPicture.pairIndex+1)+' for the largest preview difference.':
                'Check the filmstrip for changes between sampled pictures.'),{pair:peakPicture?.pairIndex});
        }
        if (result.audioTracks?.filter(Boolean).length===2) {
            const timing=desk.timingFinding();
            add('sync','Both soundtracks were measured. '+(timing?
                timing.text+' Inspect pair '+(timing.pair+1)+' near the marked window.':
                'No reliable relative drift estimate. Open A/V sync to see why.'),{pair:timing?.pair});
        }
    }
    for (const side of sides) {
        for (const {text,kind} of transportNotes(side)) add('ts',text,{side,kind});
    }
    if(q) {
        const unmatched=q.referenceCount+q.candidateCount-2*q.count;
        add('vmaf',q.count+' picture pairs contributed to VMAF. '+(unmatched?unmatched+' unpaired positions across both files did not affect the score. ':'')+
            (q.hlg?'This compares HLG signals only. It cannot predict HDR viewing quality.':
            'Open Worst pair to inspect the picture behind the score.')+(q.scaled?' The working picture was reduced to '+q.target.join(' × ')+'.':''));
    }
    const list=$('gi-notes'), status=$('gi-status');
    list.replaceChildren();
    if (!items.length && trial.saved) { status.textContent='Saved evidence. Choose Analyze for a fresh report.';return; }
    const evidence=readings();
    const facts=reportFacts(evidence);
    if (!items.length && !facts) { status.textContent='Inspect a recording or compare two clips for more evidence.';return; }
    const remote=mode==='paired', portable=mode==='tinybert';
    const overview=mode==='standard' && !question;
    // In note search, a topic such as 'packet' is a ranking request.
    // Only an explicit overview should skip the local search.
    const summary=overview?measuredSummary('summary',evidence):
        portable?measuredSummary(question,evidence):measuredAnswer(question,evidence);
    const assist=portable || remote;
    let source=remote?$('gi-model').selectedOptions[0].textContent:writerName();
    let first=null, written=null, issue='';
    const browser=mode==='local' && !nativeWriter && $('prompt-task').value!==draftPost;
    const writing=writerMode(mode), style=$('gi-style').selectedOptions[0].textContent;
    const joint=!assist && jointReading(question,facts);
    const custom=joint && writing && !!promptPreferences()?.instructions;
    const noScore=/\bVMAF\b/i.test(question) && !evidence.quality?.count && !joint;
    const unavailable=!assist && (joint?joint.missing:
        [missingReading(question,facts),noScore?'No VMAF score yet. Open VMAF to compare two recordings.':''].filter(Boolean).join(' '));
    const fallback=packet?.text || summary || reportOverview(evidence) || facts;
    if (writing && facts && !unavailable) {
        showMeasurements(joint?jointReply(joint,null).answer:fallback);
        $('gi-cancel').hidden=false;
        $('gi-read').hidden=true;
        status.textContent='Asking '+source+' about these results…';
        if (event.isTrusted) {
            try {
                if (autoWrite && !autoWrite.done) stopWriting();
                written=await withModelActivity(signal,()=>writeReport(question,packet?.text || facts,event,signal,false,message=>{issue=message;}));
            } catch { /* Keep the measurements visible even if the service stops. */ }
        }
    } else if (assist && !overview && !summary && items.length>=2) {
        $('gi-cancel').hidden=false;
        $('gi-read').hidden=true;
        status.textContent=portable?'Finding relevant notes with TinyBERT…':'Asking paired Ollama to choose the first check…';
        const canceled=new Promise(resolve=>signal.addEventListener('abort',()=>{
            if(remote)pairedService?.cancel();
            resolve(null);
        },{once:true}));
        async function rank() {
            if (portable) {
                const choice=await browserModel.rank(items,signal);
                if (choice) source='TinyBERT · '+choice.backend;
                return choice?.index;
            }
            if (remote) return pairedService?.rank(items,event);
        }
        try {first=await withModelActivity(signal,()=>Promise.race([rank(),canceled]));}
        catch { /* The measured notes are complete without inference. */ }
    }
    if(rev!==guideRevision)return;
    if (revision!==reportRevision || (packet && localPacketReading(question)?.text!==packet.text)) {
        $('gi-advice').hidden=true;
        status.textContent='The report changed. Ask again for current measurements.';
        return;
    }
    if (signal.aborted || !Number.isInteger(first) || first<0 || first>=items.length) first=null;
    status.textContent=signal.aborted?'Review canceled. Showing measured notes.':
        first!==null?'First check selected by '+source+'. Measurements unchanged.':
        assist && items.length<2?'One finding. '+(portable?'TinyBERT':'The model')+' was not needed to rank it.':
        portable?'TinyBERT could not prioritize these findings. Showing measured notes.':
        remote?'Private Ollama unavailable. Check pairing in Model settings. Showing measured notes.':
        'Based on the available measurements.';
    const order=items.map((_,i)=>i);
    if(first!==null)order.unshift(...order.splice(first,1));
    const key=items.length?nativeNoteKey(items[order[0]]):null;
    let answer=signal.aborted && writing?fallback:guideAdvice[key] || fallback;
    if (!signal.aborted && joint) {
        const reply=jointReply(joint,written,custom);
        answer=reply.answer;
        if (!reply.generated) written=null;
        status.textContent=unavailable?'Partial report. No model request was sent.':
            written?source+' · Verify suggestions in Report.':
            writing?(issue || 'Measured answer. No usable suggestion from '+source+'.'):'Based on the available measurements.';
    } else if (!signal.aborted && unavailable) {
        // Retain available answers when only part of a question lacks evidence.
        answer=summary && /\b(?:pairs?|matched|matches|unpaired|alignment)\b/i.test(question)
            ?summary+' '+unavailable:unavailable;
        status.textContent='Reading unavailable. No model request was sent.';
    } else if (!signal.aborted && writing) {
        // A packet suggestion may guide inspection. Only the scan supplies
        // the numbers, since a writer can transpose the two valid counts.
        if (packet && written && ollamaPacketWriter(mode) &&
            (/\p{N}/u.test(written) || /\b(?:loss(?:es)?|lost|losing|drop(?:s|ped|ping)?|missing|discard(?:s|ed|ing)?)\b/i.test(written))) {
            written=null;
            issue='Showing the measured counters only. The suggestion included numbers or referred to packet loss.';
        } else if (nativeNotes && packet && written && /\p{N}/u.test(written)) {
            written=null;
            issue='Showing the measured counters only. The Apple Intelligence suggestion included numbers.';
        }
        // Keep app-computed readings first, even when an explanation succeeds.
        if (browser && written) {
            const lead=reportOverview(evidence);
            if (lead && written.startsWith(lead+' ')) written=written.slice(lead.length+1);
        }
        answer=browser && written?fallback+'\n\nBrowser suggestion · '+written:
            packet && written?fallback+'\n\n'+source+' suggestion · '+written:written || fallback;
        status.textContent=written?source.replace(/^the built-in browser model$/,'Browser model')+' · Verify in Report.':
            issue || 'No usable answer from '+source+'. Showing measurements. '+(modelIssue() || 'Check Models or try a shorter question.');
    } else if (!signal.aborted && summary) {
        answer=summary;
        status.textContent=overview ? 'Based on the available measurements. No model or upload needed.' :
            'Summary from measurements. No model was needed.';
    } else if (mode==='standard' && question) {
        const topic=[[/audio|sound|sync|drift/,'sync'],[/vmaf|score|quality/,'vmaf'],
            [/packet|transport|mux|pcr/,'ts'],[/gap|miss|drop|align|frame|pair/,'report']]
            .find(([match])=>match.test(question.toLowerCase()))?.[1];
        const i=links.findIndex(l=>l.tab===topic);
        answer=i>=0?items[i]:fallback;
        status.textContent=i>=0?'From your measurements.':'No direct measured answer. Showing the report overview.';
    }
    $('gi-from').textContent=written && !signal.aborted?
        ($('prompt-task').value===draftPost?'Post draft · Review before sharing':'Answer · '+style):
        first!==null?'Suggested check':'Measured answer';
    $('gi-advice').textContent=answer;
    $('gi-advice').hidden=false;
    localService?.displayed(signal,!!written);
    if ((browser || written || joint) && !signal.aborted) linkSources($('gi-reference-label'),reportSources(evidence));
    $('gi-evidence').hidden=!items.length && !$('gi-references').querySelector('.gi-sources');
    $('gi-references').open=portable || remote;
    $('gi-reference-label').textContent=portable || remote ? 'Matching notes · '+items.length : 'Sources';
    // Keep Sources in their original order. A missing reading cannot
    // justify offering an unrelated experiment for this question.
    if (!unavailable) {
        const transport=first===null && !signal.aborted && (links.every(l=>l.tab==='ts') ||
            /\b(?:packets?|pids?|mux|transport|mpeg[- ]ts)\b/i.test(question));
        findingPlan.show(order.map(i=>items[i]),transport);
    }
    for(const i of order) {
        const li=document.createElement('li'), link=document.createElement('button');
        link.type='button';link.textContent=items[i];
        link.onclick=()=>{if (rev===guideRevision) openFinding(links[i]);};
        li.append(link);list.append(li);
    }
}
$('gi-cancel').onclick=()=>guideJob?.abort();
const questionStarters={
    quality:'What does VMAF say about the picture quality?',
    gaps:'Are the gaps evidence of missing frames?',
    sound:'Does the audio drift over time?',
    packets:'What do the transport stream errors mean?'
};
for (const key of $('gi-ideas').querySelectorAll('button')) key.onclick=()=>{
    const question=$('gsi-question');
    if (question.value.trim()) return;
    question.value=questionStarters[key.dataset.topic];
    question.dispatchEvent(new Event('input',{bubbles:true}));
    question.focus({preventScroll:true});
    question.setSelectionRange(question.value.length,question.value.length);
};
// Only the question chooses these shortcuts. No changes to session switches,
// no inference, and no measurement starts when a question is edited.
function questionContext(question) {
    const panel=$('question-checks'), links=$('question-links');
    const notes=[], actions=new Map();
    const checks=question && suggestedChecks(question,false,{});
    const available=!!checks && !trial.saved;
    if (available) {
        const {audio,mux,vmaf:quality}=checks.checks;
        if (quality) {
            const score=vmaf.summary();
            if (score?.count) notes.push('VMAF · '+score.count+' scored pairs');
            else if (hasLiveInput()) notes.push('VMAF needs recordings');
            else {
                notes.push('No VMAF score yet');
                actions.set('vmaf-inspect','Open VMAF');
            }
        }
        if (audio) {
            const tracks=result?.audioTracks?.filter(Boolean).length || 0;
            if (tracks===2) notes.push('Both soundtracks measured');
            else if (hasLiveInput()) notes.push('Audio analysis needs recordings');
            else {
                notes.push(tracks?'One soundtrack measured':'No audio measurements yet');
                actions.set('tab-audio','Check audio');
            }
        }
        if (mux) {
            const decks=sides.filter(side=>muxReadings[side]?.packets).map(s=>s.toUpperCase());
            if (decks.length) notes.push('MPEG-TS · '+decks.join(' + ')+' scanned');
            else {
                notes.push('No transport scan yet');
                actions.set('tab-ts','Open MPEG-TS');
            }
        }
        if (/\b(?:gaps?|pairs?|unpaired|matches|alignment)\b/i.test(question) && result?.pairs) {
            notes.push(result.pairs.length+' preview pairs');
        }
    }
    const message=notes.join(' · ');
    panel.hidden=!message;
    if ($('question-context').textContent===message) return;
    $('question-context').textContent=message;
    links.replaceChildren();
    for (const [target,title] of actions) {
        const link=document.createElement('button');
        link.type='button';link.textContent=title+' →';
        link.onclick=()=>{
            const dest=$(target);
            if (dest.disabled) { feedback('Finish this analysis first.'); return; }
            dest.click();
            if (target.startsWith('tab-')) dest.focus();
        };
        links.append(link);
    }
}
function updateComposer() {
    const field=$('gsi-question'), button=$('gi-read');
    const mode=$('gi-model').value, search=mode==='tinybert' || mode==='paired';
    const typed=!!field.value.trim() && mode!=='paired';
    const canAsk=!search && mode!=='writing-tools' && !$('gi-review').hidden && !guideJob;
    $('gi-start').hidden=!canAsk || typed;
    questionContext(canAsk?field.value.trim():'');
    button.textContent=guideJob?'Working…':!nativeNotes && appleBlocked()?'Model setup':
        search?'Find notes':typed?'Send':'Summarize';
    field.rows=Math.min(5,Math.max(2,field.value.split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/36)),0)));
}
async function askReport(event) {
    const button=$('gi-read'), field=$('gsi-question');
    if (!event.isTrusted || guideJob || button.disabled || $('gi-model').value==='writing-tools') return;
    const question=$('gsi-focus').hidden?'':field.value.trim();
    const direct=directReportAnswer(question,muxReadings,focusChoice.value);
    if (!direct && !nativeNotes && appleBlocked()) { $('model-open').click(); return; }
    if(!direct && writerMode(answerMode()) && !promptPreferences()) {
        $('prompt-settings').open=true;
        updatePromptPreview();
        $('prompt-status').scrollIntoView({block:'center'});
        return;
    }
    const rev=++guideRevision, response=$('gi-response');
    pauseSections();
    const controller=guideJob=new AbortController();
    if (!candleDraftPending) rememberAnswer();
    candleDraftPending=$('gi-model').value==='candle';
    answerFacts=reportFacts(readings());
    $('gi-updated').hidden=true;
    findingPlan.clear();
    $('gi-evidence').hidden=true;
    if (document.activeElement===field) field.blur();
    focusChoice.disabled=button.disabled=field.readOnly=$('gi-clear').disabled=true;
    updateComposer();
    const focused=focusedReading(question);
    $('gi-prompt').textContent=focused?focused.row.label+' · '+(question || 'Explain this reading'):question || (['paired','tinybert'].includes($('gi-model').value)?
        'Which finding should I check first?':'Summarize this report');
    $('gi-answer').hidden=false;
    $('gi-start').hidden=true;
    $('gi-advice').hidden=true;
    $('gi-status').hidden=false;
    $('gi-from').textContent='LLM AI 🧠';
    $('gi-status').textContent='Reviewing measurements…';
    try {
        if (direct) {
            candleDraftPending=false;
            packetAnswerFocus=focusChoice.value;
            $('gi-notes').replaceChildren();
            showMeasurements(direct.text,direct.label);
            $('gi-status').textContent='No model request was sent.';
        } else await explainReadings(event,rev,controller.signal,question);
    }
    catch {
        if (rev===guideRevision) {
            $('gi-notes').replaceChildren();
            $('gi-advice').hidden=true;
            $('gi-status').textContent='Could not review these measurements. Try again or open Report.';
        }
    } finally {
        guideJob=null;
        refreshWriterButton();
        // Do not replace the canceled answer with another inference job.
        if (controller.signal.reason!=='media-priority') {
            if (!autoWrite && $('gi-auto-write').checked) queueMicrotask(updateOverview);
            else explainSections(autoWrite);
        }
        $('gi-cancel').hidden=true;
        focusChoice.disabled=button.hidden=button.disabled=field.readOnly=$('gi-clear').disabled=false;
        if (rev===guideRevision) {
            if (controller.signal.aborted && $('gi-advice').hidden) $('gi-status').textContent='Question canceled.';
            if (!controller.signal.aborted && !candleDraftPending && !$('gi-advice').hidden) field.value='';
            $('gi-previous').hidden=false;
            $('gi-history-toggle').hidden=!$('gi-history').childElementCount;
        }
        guideMode();
        if (rev===guideRevision && response.getClientRects().length &&
            [document.body,$('bay-gsi'),button,response,$('gi-cancel')].includes(document.activeElement)) {
            response.focus({preventScroll:true});
            response.scrollIntoView({block:response.offsetHeight>innerHeight/2?'start':'center'});
        }
    }
}
$('gi-read').onclick=askReport;
$('gsi-question').onkeydown=event=>{
    if (event.key==='Enter' && !event.shiftKey && !event.isComposing) {event.preventDefault();askReport(event);}
};
let previousMode;
function guideMode() {
    const mode=$('gi-model').value, writing=writerMode(mode), pairedText=mode==='paired-text';
    const route=$('answer-route');
    const previousModeWasTools=previousMode==='writing-tools';
    previousMode=mode;
    const systemTools=mode==='writing-tools';
    // Put the handoff above past answers. Never present system selection
    // as a chat response, send a question or discard a draft on a switch.
    const panel=$('apple-tools');
    if (systemTools) $('gi-turns').before(panel);
    else if (previousModeWasTools) {
        panel.open=false;
        $('external-review').before(panel);
    }
    $('gi-chat').hidden=systemTools;
    focusVisibility();
    refreshWritingTools();
    $('apple-check').hidden=!nativeWriter || appleReady || !['standard','local'].includes(mode);
    // Describe only the selected route. Paired requests and the system
    // handoff have their own disclosures, separate from on-device answers.
    const hint=systemTools?'apple-how':pairedText?'gi-disclosure':mode==='paired'?'paired-disclosure':route.id;
    route.hidden=hint!==route.id;
    if (!route.hidden) {
        if (mode==='candle') route.textContent='Choose Whole report or one reading below. Ask a question or leave it blank for a summary. Your question and measured values stay on this device.';
        else if (mode==='tinybert') route.textContent='TinyBERT finds existing notes. Choose Measurements for a factual summary or open Models for a writer.';
        else if (appleBlocked()) route.textContent=nativeNotes?
            'Ask uses Measurements while Apple Intelligence is unavailable. Choose Check again after changing Settings.':
            'Choose Measurements for answers on this device without an AI writer.';
        else if (mode==='ollama') route.textContent='Local Ollama receives your question and readings. Choose Measurements to skip the AI writer.';
        else if (writing) route.textContent='Your question and readings stay on this device. Choose Measurements to skip the AI writer.';
        else if (mode==='standard' && candleBridge?.storageOnly)
            route.textContent='Ask shows measurements without an AI writer or download. Candle is temporarily off to prevent tab reloads.'+
                (appleWeb?' For a written summary, choose Writing Tools → Select report text → Summarize if available.':'');
        else route.textContent='Answers use readings on this device without an AI writer. '+
            (appleReady?'Choose Apple Intelligence in the Model menu for a written summary.':
             appleWeb?'For a written summary, choose Writing Tools in the Model menu, tap Select report text, then choose Writing Tools → Summarize if available.':
             'Open Models to check available writers.');
    }
    $('gi-model').setAttribute('aria-describedby',hint);
    $('gi-local-controls').hidden=$('prompt-settings').hidden=!writing || appleBlocked();
    $('gi-disclosure').hidden=!pairedText;
    updatePromptPreview();
    $('gi-auto-option').hidden=$('gi-auto-write').disabled=(!writing && (mode!=='candle'||!!candleMac)) || pairedText || appleBlocked() || hasLiveInput();
    $('gi-auto-option').title=mode==='candle'?'Add a local Candle summary to Report after analysis':'Summarize each analysis and explain measured topics when What changed? is open';
    $('gi-style').disabled=!writing;
    $('gsi-focus').hidden=mode==='paired';
    $('gi-disclosure').textContent=pairedText?
        'Send or Summarize shares your question, instructions, writing style and measurements with your paired computer. Your video stays here.':
        'Local only · Your question and readings stay here.';
    $('gsi-question-label').textContent=mode==='tinybert'?'Search the notes':'Ask about your results';
    $('gsi-question').placeholder=mode==='tinybert'?'Find notes about timing…':'Ask about this report…';
    $('gsi-about').hidden=true;
    updateComposer();
}
guideMode();
$('gi-model').onchange=()=>{
    const mode=$('gi-model').value;
    if (mode===previousMode && mode!=='ollama') return;
    if (candleMac && previousMode==='candle' && mode!=='candle') $('candle-mac-clear').click();
    // A change of writer never resubmits a prompt or opts a new service into
    // background requests. Leave completed exchanges and the draft intact.
    if (guideJob) {
        ++guideRevision;
        guideJob.abort();
        $('gi-status').textContent='Model changed. Send again when ready.';
    }
    stopWriting();
    $('gi-auto-write').checked=$('ollama-auto').checked=false;
    if (mode==='local' && nativeWriter) syncAppleSummary();
    refreshWriterButton();
    $('ollama-auto-option').hidden=mode!=='ollama';
    guideMode();
    guideIdle();
};
$('report-auto-apple').onchange=()=>{
    if (!nativeWriter || !appleReady || $('gi-model').value!=='local') return;
    $('gi-auto-write').checked=$('report-auto-apple').checked;
    $('gi-auto-write').dispatchEvent(new Event('change'));
};
$('gi-auto-write').onchange=()=>{
    if (nativeWriter && $('gi-model').value==='local') appleAuto=$('gi-auto-write').checked;
    $('ollama-auto').checked=$('gi-model').value==='ollama' && $('gi-auto-write').checked;
    updateOverview();
};
$('ollama-auto').onchange=()=>{
    if ($('gi-model').value!=='ollama') return;
    localService?.cancelTest();
    $('gi-auto-write').checked=$('ollama-auto').checked;
    updateOverview();
};
$('gi-style').onchange=()=>{
    // Keep past answers and the draft. Explicit questions require another Send.
    if (!writerMode($('gi-model').value)) return;
    stopWriting();
    if (guideJob) {
        ++guideRevision;
        guideJob.abort();
        $('gi-status').textContent='Writing style changed. Send your question again or choose Summarize.';
    } else if ($('gi-auto-write').checked) updateOverview();
};
$('gsi-question').addEventListener('input',updateComposer);
$('gsi-question').addEventListener('input',updatePromptPreview);
$('gi-style').addEventListener('change',updatePromptPreview);
taskPicker($('prompt-task'),$('prompt-instructions'),'Custom / built-in default');
$('prompt-settings').ontoggle=updatePromptPreview;
function promptEdited(){
    updatePromptPreview();
    if (!writerMode($('gi-model').value))return;
    stopWriting();
    // Never call inference on a keystroke, including when automatic summaries are enabled.
    if (guideJob)guideJob.abort();
    if (promptPreferences() && $('prompt-task').value!==draftPost)
        $('prompt-status').textContent='Ready for your next question or summary.';
}
$('prompt-instructions').oninput=promptEdited;
$('prompt-options').oninput=promptEdited;
$('prompt-reset').onclick=()=>{
    $('prompt-task').selectedIndex=$('prompt-context').selectedIndex=$('gi-style').selectedIndex=0;
    $('prompt-instructions').value='';
    for(const input of $('prompt-options').querySelectorAll('input'))input.value=input.defaultValue;
    promptEdited();
    $('prompt-status').textContent='Defaults restored.';
};

function reportLine(id,text,tab,newReport=false) {
    const row=$(id);
    row.replaceChildren();
    row.hidden=!text;
    if (text) {
        const btn=document.createElement('button');
        btn.type='button';
        btn.textContent=text;
        btn.onclick=()=>{
            if (tab==='ts') {
                const side=id.slice(-1);
                openFinding({tab,side,kind:muxReadings[side]?.tail && !muxReadings[side].errors.some(Boolean)?'tail':'mux'});
            } else {$('tab-'+tab).click();$('tab-'+tab).focus();}
        };
        row.append(btn);
    }
    refreshGuide(newReport);
    $('extra-report').hidden=![...$('extra-report').children].some(el=>!el.hidden);
}
// Only aggregate counters go to the optional hint. A later deck selection,
// a different backend or switching the model off invalidates pending work.
const patternToken={a:null,b:null};
async function explainMux(side,d) {
    const token=patternToken[side]={}, box=$('ts-patterns');
    const id='pattern-'+side;
    $(id)?.remove();
    box.hidden=!box.childElementCount;
    if (!$('auto-ai').checked || !d?.errors) return;
    const row=document.createElement('p');
    row.id=id;
    const prefix=side.toUpperCase()+' · ';
    row.textContent=prefix+'Checking error counts…';
    box.append(row);
    box.hidden=false;
    const requested=$('ai-backend').value;
    let text='Local model unavailable.';
    try {
        const {triageTransport}=await import('./transport-ai.js?v=studio023');
        if(patternToken[side]!==token)return;
        const data=await triageTransport({packets:d.packets,errors:d.errors},requested);
        if (data?.label==='clear') text='No mux errors counted. No error pattern to check.';
        else if (d.packets<960 || d.errors.reduce((x,y)=>x+y,0)<4)
            text='Pattern check needs at least 960 packets and four errors. Packet counts are still available.';
        else if (!data) text=requested==='webgpu'?'WebGPU unavailable. Select Auto or CPU.':text;
        else {
            const labels={localized:'Errors cluster in one area',recurrent:'Errors appear in separate bursts',
                distributed:'Errors span the recording',uncertain:'No clear pattern'};
            text='LLM AI 🧠 · '+labels[data.label]+' · '+(data.backend==='webgpu'?'WebGPU':'CPU / Wasm')+
                ' · '+data.total+' errors in '+d.errors.filter(Boolean).length+' of 96 sections by packet position. Trained on simulated faults. Cause unknown.';
        }
    } catch { /* An optional hint must never block or replace measurements. */ }
    if (patternToken[side]===token) row.textContent=prefix+text;
}
function refreshPatterns() {
    $('ai-backend').disabled=!$('auto-ai').checked;
    for(const side of sides) explainMux(side,muxReadings[side]);
}
$('auto-ai').onchange=$('ai-backend').onchange=refreshPatterns;
function receiverSummary(side) {
    const r=meter.timing(side);
    if(!r)return '';
    return r.mode.toUpperCase()+' · '+r.accepted.toLocaleString()+' datagrams'+
        (r.iat.intervals?' · Peak IAT '+(r.iat.max_ns/1e6).toFixed(2)+' ms':' · No measured interval');
}
function renderMuxLine(side,d,newReport=false) {
    const title=side.toUpperCase()+' · TS · ';
    const text=!d?'':d.pending?'Reading packets…':d.failed?'Scan unavailable · Check MPEG-TS':
        (d.selectedCopy?'Selected video copy · ':d.original || !desktop?'Original · ':'Scan only · ')+d.programs+(d.programs===1?' program · ':' programs · ')+d.pids+' PIDs · '+
        d.packets.toLocaleString()+' packets · '+d.cc+' CC · '+d.tei+' TEI · '+d.crc+' CRC · '+d.invalid+
        ' malformed'+(d.tail?' · '+d.tail+(d.tail===1?' trailing byte':' trailing bytes'):'');
    const timing=d?.packets && receiverSummary(side);
    reportLine('report-mux-'+side,text && title+text+(timing?' · '+timing:''),'ts',newReport);
}
function reportTransport(side,d) {
    explainMux(side,d);
    const replaced=!!muxReadings[side]?.packets && muxReadings[side]!==d;
    muxReadings[side]=d;
    renderMuxLine(side,d,replaced);
    const r=recordings[side], source=d?.packets?meter.textSource(side):null;
    const follow=!!(source && !desktop && !r?.reviewOnly && d.videos.length);
    const demo=pageDemos.get(r?.file);
    tapeText.load(side,source,{follow,demo:!!demo,initialTicks:demo?.initialTicks,preferCC:!!demo?.programs});
    if (desktop && source && demo?.programs)
        tapeText.select(side,demo.programs[side],0,false);
    if (follow && r?.options && r.selection)
        tapeText.select(side,r.selection.program+':'+r.selection.pid,r.video?.transportTrim?.skippedPackets);
    if (d?.packets) programOptions(side,d);
    else if (d?.failed && !desktop && packetOnly[side] && !files[side])
        status('Deck '+side.toUpperCase()+' · Cannot read the program map. Check MPEG-TS for details.',true);
    if (!desktop && recordings[side] && !task) sync();
}
// The choice changes presentation only. Keep it across comparisons in this
// window, without persisting file identifiers or changing the scoring pass.
const qualityModel=$('quality-model');
function renderQualityMeans(data) {
    const panel=$('file-quality'), metrics=$('quality-metrics');
    panel.hidden=!data;
    metrics.replaceChildren();
    if (!data) {
        for (const field of panel.querySelectorAll('.summary [id], #quality-context'))
            field.textContent='';
        $('quality-technical').open=false;
        return;
    }
    const similarity=qualityModel.value==='neg';
    const lead=similarity?'neg':'v1', other=similarity?'v1':'neg';
    const label={neg:'VMAF NEG',v1:'VMAF v1'};
    const model={neg:'0.6.1',v1:'1.0.16 · 3H'};
    display('quality-lead',similarity?'Similarity':'Perceptual');
    display('quality-mean',data.means[lead].toFixed(2));
    display('quality-version',label[lead]+' · '+model[lead]);
    display('quality-other',label[other]);
    display('quality-alt',data.means[other].toFixed(2));
    display('quality-alt-version',model[other]);
    display('quality-legacy',data.means.legacy.toFixed(2));
    display('quality-count',data.count);
    display('quality-coverage','A '+data.count+'/'+data.referenceCount+' · B '+data.count+'/'+data.candidateCount);
    display('quality-context',data.context);
    for (const [name,value] of data.metrics) {
        const term=document.createElement('dt'), reading=document.createElement('dd');
        term.textContent=name;
        reading.textContent=value;
        metrics.append(term,reading);
    }
    $('quality-technical').hidden=!metrics.childElementCount;
}
qualityModel.onchange=()=>{ renderQualityMeans(vmaf.summary()); refreshStats(); };
$('quality-graphs').onclick=()=>openFinding({tab:'vmaf'});
// A phase transition should update the measured fallback even when a score
// never arrives. Avoid restarting a model for each progress tick.
new MutationObserver(()=>{
    if (!$('gi-overview').hidden) renderReadings(readings());
}).observe($('vmaf-strip'),{attributes:true,attributeFilter:['hidden','data-state']});
function reportQuality(data) {
    if (result) refreshStats();
    renderQualityMeans(data);
    if (data) dismissQuality();
    // The VMAF tab redraws its graph and emits the same summary on every
    // visit. Following a source must not clear the chat or run the model again.
    const text=data?.encodedOrder ?
        'VMAF · Encoder order · '+data.count+' distinct pictures scored · '+
        data.encodedOrder.repeated+' repeated outputs · '+data.encodedOrder.dropped+' skipped inputs · View graphs →' :
        data && !$('results').hidden ?
        'VMAF · A '+data.count+'/'+data.referenceCount+' · B '+data.count+'/'+data.candidateCount+' scored · View graphs →' : data?.text;
    if ($('report-quality').textContent===(text || '')) return;
    reportLine('report-quality',text,'vmaf');
}
function runMeter(side) {
    const r=recordings[side];
    if (r) meter.scan(side,r.file,desktop?r.selection:null,!desktop && (r.replay?.pick ?? r.archived)?.kind==='selected-video');
}
function autoTransport(side,file,selection) {
    recordings[side]={file,selection};
    if (!$('auto-mux').checked) return false;
    runMeter(side);
    return true;
}
$('options-open').onclick=()=>{
    $('checks-status').textContent='Checks apply immediately for this session. Picture and timing stay on.';
    extraOptions.showModal();
    extraOptions.scrollTop=0;
};
$('options-close').onclick=()=>extraOptions.close();
mountModelSetup($,ready=>{
    appleReady=ready;
    syncAppleSummary();
    guideMode();
    refreshWriterButton();
});
if(nativeModels){
    const summary=$('model-setup').querySelector('summary');
    summary.textContent='Candle · '+summary.textContent;
}
// iOS can expose even hidden <option>s as grey rows. Each provider keeps
// its own option and adds it back when it becomes available.
for (const option of $('gi-model').querySelectorAll('option:disabled')) option.remove();
$('auto-mux').onchange=()=>{
    for (const side of sides) {
        if (!recordings[side]) continue;
        if ($('auto-mux').checked) runMeter(side);
        else meter.reset(side);
    }
};
$('auto-audio').onchange=()=>{if (!$('auto-audio').checked) desk.cancelAudio();};
// A one-run choice stays in the monitor while comparing, then in Report.
// Never pause the comparison or carry the choice to a different file pair.
const offer=$('quality-offer');
let includeScore=false;
function dismissQuality() {
    includeScore=false;
    offer.hidden=true;
}
function offerQuality() {
    if (queueVmaf.disabled || queueVmaf.checked || overrides.has('vmaf') ||
        !scoreFile('a') || !scoreFile('b') || vmaf.summary()) return;
    $('empty').append(offer);
    display('offer-label','Score both full files with VMAF?');
    display('offer-later','Later');
    show('offer-add',true);
    offer.hidden=false;
}
$('offer-later').onclick=()=>{
    if (includeScore) vmaf.queue(false);
    dismissQuality();
};
$('offer-add').onclick=()=>{
    if (queueVmaf.disabled || offer.hidden) return;
    if (!task && result) {
        dismissQuality();
        if (extraRun) extraRun.startScore();
        else void scoreComparison(result);
        return;
    }
    includeScore=true;
    vmaf.queue(true);
    display('offer-label','VMAF after comparison');
    display('offer-later','Undo');
    show('offer-add',false);
};
function measuredAudio(data) {
    const scanned=sides.filter((_,i)=>data.audioTracks?.[i]).join(' + ').toUpperCase();
    return scanned ? 'Audio measured · '+scanned+' · Open levels' : null;
}
async function scoreComparison(data) {
    const done=await vmaf.runAfterCompare();
    if (result===data && !task && !done && !vmaf.summary() && $('vmaf-strip').hidden)
        reportLine('report-quality','VMAF could not start · Check the VMAF panel','vmaf');
}
function reportAudioScan(data,finished,resume) {
    if (finished!=='activation') {
        reportLine('report-sound',!finished?'Audio scan cancelled':measuredAudio(data) || 'No audio readings · Check Audio','audio');
        return;
    }
    const decks=sides.filter((_,i)=>data.sequences[i].length && !data.audioTracks?.[i]).join(' + ').toUpperCase();
    reportLine('report-sound','Tap to measure audio · '+decks+' · Browser needs a tap to start','audio');
    const button=$('report-sound').querySelector('button');
    button.onclick=()=>{
        if (result!==data || task || hasLiveInput() || button.disabled || !button.isConnected) return;
        button.disabled=true;
        return resume();
    };
}
async function afterMeasurement(data,inspect,previous=null) {
    // A tap can resume audio before or after the first pass settles. Give it
    // its own lifetime, but keep any score attempt, even a cancelled one.
    const run={score:previous?.score};
    extraRun=run;
    const current=()=>extraRun===run && !task && result===data && !hasLiveInput();
    // The file scorer owns its worker, progress and cancellation. Start it
    // once, including when the user adds it while audio is already running.
    run.startScore=(explicit=false)=>{
        if ((run.score && !explicit) || inspect || !current() || queueVmaf.disabled || vmaf.summary() || vmaf.busy()) return;
        dismissQuality();
        if (sides.some(side=>scanMode(side)!=='off' || isTransportPreview(files[side]))) {
            reportLine('report-quality','VMAF skipped · Use progressive originals without a converted TS preview','vmaf');
            return;
        }
        run.score=scoreComparison(data);
    };
    try {
        if (!current()) return;
        if (previous) desk.prepareAudio();
        else {
            vmaf.queue(false);
            if (vmaf.summary()) vmaf.recall();
            else {
                reportQuality(null);
                if (queueVmaf.checked || includeScore) run.startScore();
            }
        }
        // The two silent field reels have no audio streams. Keep the operator's
        // analyzer choices intact when switching back to a reel with sound.
        const kind=reelKind();
        if (kind && reels[kind].silent && $('auto-audio').checked) {
            reportLine('report-sound','Video only · No audio tracks on this test pair','audio');
        } else if (previous || $('auto-audio').checked) {
            const finished=await desk.measureAll(current,deck=>
                reportLine('report-sound','Measuring audio · '+deck+' · Open Audio to cancel','audio'));
            if (current()) reportAudioScan(data,finished,()=>afterMeasurement(data,inspect,run));
        }
    } finally {
        // Wait only for the combined overview, never to start either pass.
        if (run.score) await run.score;
        if (extraRun===run) {
            if (includeScore) dismissQuality();
            extraRun=null;
            updateOverview();
        }
    }
}
const pageDemos=new WeakMap();
const tapeText=mountTapeText({
    native:desktop,stop:()=>player.stop(),
    onTracksChanged:k=>{
        reviewCopy.textChanged(k);
        queueMicrotask(()=>{if (!$('gi-overview').hidden) renderReadings(readings());});
    },
    seek:(side,timeUs)=>!task && seekTime(side,timeUs),
    selectProgram:(side,value)=>{
        const deck=$('ts-video-'+side);
        if (deck.disabled) {
            $('text-program-'+side).value=deck.value;
            return status('Finish analysis before switching programs.',true);
        }
        deck.value=value;
        loadProgram(side,'0',true);
    }
});
const meter = mountPacketMonitor(desktop, {
    onReading:reportTransport,
    onTiming:()=>{
        for(const side of sides)if(muxReadings[side]?.packets)renderMuxLine(side,muxReadings[side]);
        refreshGuide();
    },
    getResult: () => result,
    seek: i => { player.stop(); visit(i); }
});
if (desktop) {
    for (const side of sides) {
        const control=$('scan-'+side);
        control.add(new Option('Off · original','off'));
        for (const [order,name] of [['tff','Top first'],['bff','Bottom first']]) {
            for (const mode of ['frame','field'])
                control.add(new Option(name+' · one per '+mode,order+'-'+mode));
        }
        control.value='off';
        control.onchange=()=>{
            if (task) return;
            invalidateComparisons(side);
            vmaf.changed();
            reset('Field settings changed','The next report will use this selection.');
            sync();
            status('Deck '+side.toUpperCase()+' · '+control.selectedOptions[0].text+'.');
            previewAfterEdit();
        };
    }
    $('picture-settings').addEventListener('input', event=>{
        if (task) return;
        invalidateComparisons(event.target.id.endsWith('-b')?'b':'a');
        vmaf.changed();
        reset('Picture settings changed','The next report will use these settings.');
        sync();
        status('Cadence · Picture settings changed.');
    });
    $('picture-settings').addEventListener('change',previewAfterEdit);
    show('scan-controls',true);
}
for (const side of sides) $(side).accept+=',.m4v,.qt,.mkv,.mxf,.nut,.avi,.ts,video/mp2t';
let pendingRendition = '';
if (desktop) {
    // The native picker alone owns file grants. Raw recordings picked in the
    // transport inspector must never be replaced by playable MP4s.
    document.addEventListener('click',event=>{
        const input=event.target;
        if (!(input instanceof HTMLInputElement) || input.type!=='file') return;
        const deck=sides.includes(input.id) ? input.id : '';
        window.groovyDeckPicker=input.dataset.savedReview ? 'saved-b-review-'+input.dataset.savedReview :
            input.id==='saved-b-picker' && savedB ? 'saved-b-'+savedB.token :
            input.id==='delivery-files' ? input.id :
            deck && pendingRendition ? 'delivery-'+deck+'-'+pendingRendition : deck;
    },true);
    $('limits').querySelector('span').textContent='Choose file opens compatible TS programs. Set fields, size and range in Cadence.';
}
function isTransportPreview(file) {
    return !!desktop && !!file?.name?.endsWith(' (TS preview).mp4');
}
const selected = {a:null,b:null};
const tsReport = mountTransport(() => player.stop());
function clockOrigin(side,origin) {
    const m=result?.metadata?.[side], first=result?.sequences[side]?.[0]?.timeUs;
    if (!m || first==null) return null;
    // The local FFmpeg preview and file score are both zeroed at the
    // first picture. A trimmed preview keeps the deck's absolute times.
    if (m.fileDecode || m.ts || m.queue || origin===0) return 0;
    if (desktop && m.decoded && !m.scan?.active && !isTransportPreview(localFiles[sides[side]]))
        return Number.isSafeInteger(origin) ? origin : null;
    // With edited media, the element clock may use a different origin.
    // Only bind the two clocks if the opening picture disambiguates them.
    if (!result.starts?.[sides[side]] && !result.truncated?.[side] && !m.overview) {
        if (Math.abs(first)<=1) return 0;
        if (Number.isSafeInteger(origin) && Math.abs(first-origin)<=1) return origin;
    }
    return null;
}
const vmaf = mountVmaf({seekTime, clockOrigin, desktop, selected, saveRows, onSummary:reportQuality,
    isAV1Review:file=>av1Deliveries.has(file),
    isSavedOriginal:file=>!!file && file===savedB && file===scoreOnlyB,
    onManual(){
        cancelPreviewStart();
        // Explicit original-file review takes precedence over pending playback.
        savedPictureCheck?.abort();
    },
    localFiles:{get a(){return scoreFile('a');},get b(){return scoreFile('b');}},
    pendingVideo:()=>!desktop && sides.find(side=>packetOnly[side] && !localFiles[side]),
    hasScan: () => sides.some(side => scanMode(side)!=='off'),
    picture: () => pictureEnabled() ? sides.map(side=>pictureOptions(side)) : null,
    scheduleFor:activeSchedule,
    match: (decks,signal) => compareWindows(decks,{a:0,b:0},signal,true),
    ready: () => !task && canScore(),
    pause: () => player.stop()});
const viewer=mountGraphViewer({seekTime,saveRows,stop:()=>player.stop(),read:()=>result,
    alternatives:()=>{
        if (variants.length<2 || !comparisonSnapshot()) return;
        return {active:activeVariant,score:fileMeasurement(),slots:variants.map(({saved,file},slot)=>
            slot!==activeVariant && saved?.files.a===localFiles.a && saved.files.b===file ? saved : null)};
    },
    traces:()=>[...vmaf.traces(),...signals.traces(),...desk.traces()]});
function showTransportSummary() {
    const panel=$('ts-overview'), data=tsReport.summary();
    panel.replaceChildren();
    $('ts-inspect').hidden=!data;
    if (!data) return;
    const line=document.createElement('p');
    line.textContent=(data.verified?'Recordings verified':'Report only · Unverified files')+' · '+data.count+' matched pairs';
    panel.append(line);
    data.decks.forEach((d,i)=>{
        const text=document.createElement('p');
        text.textContent='AB'[i]+' · Program '+d.program+' · Video PID '+d.pid+' · '+d.pictures+' pictures'+
            (d.cues!=null?' · '+d.cues+' cues':'')+
            (d.tail_bytes?' · Incomplete last packet ('+d.tail_bytes+' bytes excluded)':'');
        panel.append(text);
    });
}
if (desktop) $('ts-deck-guide').textContent='Choose a .ts on either deck for playback and graphs. Scan below for packets only, including unsupported video codecs.';
// A program map describes the available choices. The AAC reader still has
// to validate the selected stream before sound can start.
function monitorHelp(side) {
    const r=recordings[side];
    if (!r?.selection || r.video!==files[side]) return '';
    const tracks=r.encodeAudio;
    if (!tracks) return 'Sound unavailable · audio map could not be verified.';
    if (!tracks.length) return 'Picture only. No audio track is listed.';
    if (!tracks.some(t=>t.codec==='AAC')) {
        if (tracks.length===1) {
            const {pid,codec}=tracks[0];
            if (!codec || codec==='Unknown private stream')
                return 'Picture only. PID '+pid+' is an unidentified stream. Audio type unknown.';
            const label=codec.endsWith(' audio')?codec:codec+' audio';
            return 'Picture only. '+label+' (PID '+pid+') can’t play here.';
        }
        return 'Picture only. This player needs AAC. Detected '+tracks.map(programAudioLabel).join(', ')+'.';
    }
    if (tracks.length>1 && !r.monitorTrack && !$('ts-listen-'+side).closest('[hidden]'))
        return 'Sound unavailable · select an AAC track under Listen '+side.toUpperCase()+'.';
    return '';
}
// The graph can inspect any PID without changing a picture already under
// review. The deck alone owns the decoder selection and its cache identity.
function monitorOptions(side,tracks=[]) {
    const box=$('ts-listen-'+side), showChoice=tracks.length>1 && tracks.some(t=>t.codec==='AAC');
    box.replaceChildren();
    box.hidden=box.labels[0].hidden=$('ts-listen-note-'+side).hidden=!showChoice;
    if (!showChoice) return;
    box.add(new Option('Choose audio…',''));
    for (const t of tracks) {
        const entry=new Option(programAudioLabel(t),String(t.pid));
        entry.disabled=t.codec!=='AAC';
        box.add(entry);
    }
}
function programAudioLabel(t) {
    return (t.language || 'Untagged')+' · '+t.codec+' · PID '+t.pid;
}
for (const side of sides) $('ts-listen-'+side).onchange=event=>{
    const r=recordings[side];
    if (!r?.selection || r.video!==files[side]) return;
    const id=event.target.value;
    const track=r.encodeAudio?.find(t=>t.codec==='AAC' && String(t.pid)===id);
    // Never transfer a monitoring preference into a recipe or a different source.
    r.monitorTrack=track?{pid:track.pid,...(track.language?{language:track.language}:{})}:undefined;
    player.changeMonitor(side);
};
function forgetVideo(side) {
    monitorOptions(side);
    recordings[side]?.controller?.abort();
    $('ts-video-'+side).replaceChildren();
    show('ts-select-'+side,false);
    display('ts-ready-'+side,'');
}
function programNote(side,text,problem=false) {
    display('ts-ready-'+side,text);
    $('ts-ready-'+side).classList.toggle('problem',problem);
}
function programOptions(side,data) {
    const recording=recordings[side];
    if (desktop || !recording || recording.reviewOnly || recording.options || !data?.packets) return;
    const select=$('ts-video-'+side), videos=data.videos;
    recording.options=videos;
    select.replaceChildren();
    if (videos.length!==1) select.add(new Option(videos.length?'Choose a program…':'No video found',''));
    for (const v of videos) select.add(new Option('Program '+v.program+' · PID '+v.pid+' · '+v.codec,v.program+':'+v.pid));
    show('ts-select-'+side,true);
    if (recording.preferred) {
        const {program,pid,cue}=recording.preferred;
        recording.preferred=null;
        if (!videos.some(v=>v.program===program && v.pid===pid)) {
            select.value='';
            programNote(side,'Saved service unavailable. Choose a program.',true);
            return sync();
        }
        select.value=program+':'+pid;
        return void loadProgram(side,cue);
    }
    if (recording.compareFrom && videos.length>1) {
        const other=videos.filter(v=>v.program+':'+v.pid!==recording.compareFrom);
        if (other.length===1) {
            select.value=other[0].program+':'+other[0].pid;
            return void loadProgram(side);
        }
        programNote(side,'A stays on the reference program. Pick a different video on B to compare.');
        select.focus();
        sync();
        return;
    }
    if (recording.replay) {
        const {pick,cue,packets}=recording.replay;
        recording.savedPackets=packets;
        recording.replay=null;
        if (videos.length!==1 || videos[0].program!==pick.program || videos[0].pid!==pick.pid)
            return programNote(side,'Saved program changed. Choose the original recording.',true);
        recording.archived=pick;
        return void loadProgram(side,cue);
    }
    if (videos.length===1) return void loadProgram(side);
    programNote(side,videos.length?'Choose the picture for playback, comparison and VMAF.':'Check the program tables in MPEG-TS.',!videos.length);
    sync();
    if (!task && !result) display('help',videos.length?'Select the program to compare on each tape.':'See MPEG-TS for packet details.');
}
async function loadProgram(side,cue='0',explicit=false) {
    if (explicit && interruptPreview(()=>loadProgram(side,cue,true))) return;
    const r=recordings[side], control=$('ts-video-'+side);
    if (!r?.options || desktop || task) return;
    const track=r.options.find(v=>v.program+':'+v.pid===control.value);
    r.controller?.abort();
    const controller=r.controller=new AbortController(), {signal}=controller;
    const active=()=>!signal.aborted && recordings[side]===r;
    tapeText.select(side,'');
    r.video=r.selection=null;
    r.monitorTrack=r.encodeAudio=undefined;
    monitorOptions(side);
    files[side]=null;
    scoredScan=null;
    r.loading=!!track;
    selectLocal(side,null);
    invalidateComparisons(side);
    if (side==='a') referenceSelection=null;
    $('name-'+side).title='Choose a program';
    $('start-'+side).value=cue;
    deckId[side]=++selectionId;
    reset(track?'Opening video '+side.toUpperCase()+'…':'Choose a program','Packet graphs use the original recording.');
    programNote(side,track?'Reading program '+track.program+'…':'Select a video to continue.');
    sync();
    if (!track) { status('Select a video on deck '+side.toUpperCase()+'.');return; }
    try {
        // Preserve the original single-program input and its digest when
        // possible. A multiplex must supply exactly the chosen video.
        const isolate=r.options.length>1 || muxReadings[side]?.programs>1 || !!(r.file.size%188);
        const file=isolate ? await selectTransportVideo(r.file,track.program,track.pid,signal) : r.file;
        if (!active()) return;
        r.video=files[side]=file;
        r.selection={file:r.file,program:track.program,pid:track.pid};
        r.encodeAudio=meter.audioTracks(side,r.file,track.program);
        monitorOptions(side,r.encodeAudio);
        if (side==='a') referenceSelection={file};
        selectLocal(side,file);
        const title='Program '+track.program+' · Video PID '+track.pid;
        $('name-'+side).title=title;
        meter.follow(side,track);
        const trim=file.transportTrim;
        tapeText.select(side,control.value,trim?.skippedPackets);
        const limits=trim ? [
            'Selected video preview',
            trim.skippedPackets ? trim.skippedPackets+' leading video packets before first access point skipped' : '',
            trim.head+trim.tail ? (trim.head+trim.tail)+' boundary bytes excluded' : '',
            trim.omittedSEI ? trim.omittedSEI+' empty bar-data messages replaced with filler' : '',
            'Meter uses original'
        ].filter(Boolean).join(' · ') : '';
        const limitation=r.encodeAudio?.some(t=>t.codec==='AAC')?'':monitorHelp(side);
        programNote(side,r.archived?.kind==='selected-video'
            ? 'Saved video only · '+title+' · Meter reads the selected copy'
            : [isolate?limits:'Ready · '+title,limitation].filter(Boolean).join(' · '));
        if (privateMPEG2Files.has(r.file)) {
            const note=title+' · MPEG-2 packet analysis ready. Playback requires MPEG-2 decoder support.';
            programNote(side,note);
            display('placeholder','MPEG-2 TS selected');
            display('help',note);
            status('Deck '+side.toUpperCase()+' · '+note);
            return;
        }
        display('placeholder',files.a && files.b?'Ready to compare':'Ready to inspect');
        display('help',files.a && files.b?'Choose Play to review the pictures.':
            sides.some(s=>packetOnly[s] && !files[s])?'Check the other deck for a program to compare.':'Inspect this video or load the other deck.');
        status('Deck '+side.toUpperCase()+' · '+title+'. Ready to play.');
    } catch(error) {
        if (!active()) return;
        // Text can still be reviewed when the selected video can't be remuxed.
        tapeText.select(side,control.value,0,false);
        if (r.options.length===1 && control.options.length===1) control.add(new Option('Retry selection…',''),0);
        control.value='';
        const message=error?.message || 'Could not open this program.';
        programNote(side,message,true);
        display('placeholder','Program unavailable');
        display('help','Check the packet graph or select another video.');
        status('Deck '+side.toUpperCase()+' · '+message,true);
    } finally {
        if (active()) {
            r.loading=false;
            sync();
            if (r.video) {
                if ((r.automatic || explicit) && $('auto-preview').checked) previewOnLoad();
                else if (!r.archived) queueScannedPair();
            }
        }
    }
}
for (const side of sides) $('ts-video-'+side).onchange=()=>loadProgram(side,'0',true);

const fileDeliveryFlag=document.querySelector('meta[name="videobench-file-ts"]')?.content;
const longFilePreview=(fileDeliveryFlag==='preview' && location.hostname==='127.0.0.1') ||
    (fileDeliveryFlag==='hosted' && location.origin==='https://ensomnia.net' &&
     /^\/lab\/videobench\/(?:index\.html)?$/.test(location.pathname));
if(longFilePreview)$('ts-deck-guide').textContent+=
    ' Above 256 MiB and up to 8 GiB, Scan A and Scan B show a packet summary without changing either deck.';
async function inspectLargeRecording(file){
    if(file.size>summaryMaxBytes || file.size%188){
        status('Choose a complete .ts recording up to 8 GiB with 188-byte packets. Neither deck changed.',true);
        return;
    }
    const box=document.createElement('dialog');
    box.id='large-ts';
    const part=(tag,text)=>{
        const node=document.createElement(tag);
        node.textContent=text;
        box.append(node);
        return node;
    };
    const title=part('h2','Transport file summary');
    title.id='large-ts-heading';
    box.setAttribute('aria-labelledby',title.id);
    part('p',file.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,128));
    part('p','Read only · No playback or deck changes. Stream labels come from the last observed map.');
    const progress=part('progress','');
    progress.max=file.size;
    progress.value=0;
    progress.setAttribute('aria-label','Bytes read');
    const result=part('p','Checking all 188-byte packets…');
    result.id='large-ts-status';
    result.setAttribute('role','status');
    const details=part('div','');
    const close=part('button','Stop');
    close.type='button';
    close.id='large-ts-close';
    close.className='console-key';
    close.onclick=()=>box.close();
    box.addEventListener('close',()=>box.remove(),{once:true});
    document.body.append(box);
    box.showModal();
    try{
        const meter=createPacketMeter(file.size,null,true),stride=188*4096;
        for(let at=0;at<file.size && box.open;at+=stride){
            const end=Math.min(at+stride,file.size);
            const bytes=new Uint8Array(await file.slice(at,end).arrayBuffer());
            if(!box.open)return;
            if(bytes.length!==end-at)throw Error('The file changed. Please select it again.');
            meter.push(bytes);
            progress.value=end;
        }
        if(!box.open)return;
        const report=meter.finish();
        result.textContent=report.packets.toLocaleString('en-US')+' packets · '+report.pids.length+
            ' PIDs · '+report.programs.length+(report.programs.length===1?' program':' programs');
        const show=text=>{
            const line=document.createElement('p');
            line.textContent=text;
            details.append(line);
        };
        show('Continuity errors '+report.cc+' · TEI '+report.tei+' · CRC '+report.crc+' · Invalid '+report.invalid+
            ' · Duplicates '+report.duplicates+' · Discontinuities '+report.discontinuities);
        const counts=new Map(report.pids.map(p=>[p.pid,p.packets]));
        for(const service of report.programs.slice(0,16)){
            show('Program '+service.program+' · PMT '+service.pmt+' · PCR '+(service.pcr??'unknown'));
            for(const track of service.streams.slice(0,16)){
                show('PID '+track.pid+' · '+track.codec+' · '+(counts.get(track.pid)??0).toLocaleString('en-US')+' packets');
            }
            if(service.streams.length>16)show('Showing the first 16 streams in this program.');
        }
        if(report.programs.length>16)show('Showing the first 16 programs.');
        if(!report.programs.length)show('No complete program map was found.');
    }catch(error){
        if(box.open)result.textContent='No report. '+(error?.message||'The recording could not be read.');
    }finally{
        if(box.open){progress.hidden=true;close.textContent='Close';}
    }
}
$('compare-programs').onclick=()=>{
    if (task || !recordings.a?.video || recordings.a.options.length<2) return;
    if (recordings.b?.file===recordings.a.file) {
        $('ts-video-b').focus();
        status('Choose a different program in Video B. The reference stays in A.');
        return;
    }
    if ((files.b || packetOnly.b) && !confirm('Replace B with another program from this multiplex?')) return;
    scanRecording('b',recordings.a.file,{manual:true,automatic:true,compareFrom:$('ts-video-a').value});
};
function scanRecording(side,file,{install,manual=false,replay=null,automatic=false,compareFrom=null,reviewOnly=false,preferred=null}={}) {
    if(task || !file)return;
    if(!/\.ts$/i.test(file.name) || file.size<188 || file.size>EQUALITY_BYTES) {
        status('Choose one .ts recording up to 256 MiB.',true);
        return;
    }
    if(side==='b')clearVariants();
    deckId[side]=++selectionId;
    choose(side,null);
    packetOnly[side]=true;
    // A raw multiplex is not a VMAF input. Wait for a unique or explicit choice.
    const name=file.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,128);
    display('name-'+side,'TS · '+name);
    $('name-'+side).title=name+(desktop || reviewOnly?' · Packet scan only':' · Reading programs');
    $('pick-'+side).classList.add('picked');
    reset('Transport monitor','Review program traffic and clocks in MPEG-TS.');
    recordings[side]={file,replay,automatic,compareFrom,reviewOnly,preferred};
    // Invalidate the previous movie command before a new scan can finish.
    if (side==='a') deliveryEditor?.sync();
    sync();
    if (!manual && !$('auto-mux').checked) {
        status('TS scan off · Turn on Transport stream in Analyzers or use Scan in MPEG-TS.');
        return;
    }
    if (install) {
        install();
        return;
    }
    $('tab-ts').click();
    runMeter(side);
    status('Deck '+side.toUpperCase()+(desktop?' · Packet scan only. Choose file on the deck for playback.':' · Reading programs and packet clocks…'));
}
for (const side of sides) {
    const picker=$('ts-scan-'+side);
    $('ts-pick-'+side).onclick=()=>picker.click();
    picker.onchange=()=>{
        const file=picker.files[0];
        picker.value='';
        if(longFilePreview && file && !task && /\.ts$/i.test(file.name) && file.size>EQUALITY_BYTES){
            void inspectLargeRecording(file);
            return;
        }
        scanRecording(side,file,{manual:true});
    };
}
$('ts-inspect').onclick=()=>$('ts-open').click();
$('bay-ts').addEventListener('benchactive',showTransportSummary);
$('ts-view').addEventListener('close',()=>{
    showTransportSummary();
    sync();
    // If the verified sample opened its report before both packet scans
    // finished, the automatic score was deferred behind this dialog.
    if (sides.every(s=>pageDemos.get(recordings[s]?.file)?.flash) && !result && !vmaf.busy())
        queueScannedPair();
});
$('vmaf-view').addEventListener('close',()=>{
    sync();
});
// A delivery is selected natively before its File replaces B in the player.
// Consume this once by object identity, never by filename or picker metadata.
const acceptedDeliveries=new WeakSet(), acceptedRecordings=new WeakSet();
// Only direct, checked AV1 delivery to an occupied Mac deck B uses this
// path. Keep each exact File so a proxy stays bound to its own original.
function av1PriorFiles() {
    return variants.length ? variants.map(t=>t.file) : localFiles.b ? [localFiles.b] : [];
}
function av1HistoryHold(stopped=false) {
    if (!deckOccupied('b')) return '';
    const prior=av1PriorFiles();
    if (prior.length>=6) return 'B has six takes. Save the takes you need and open a new set before adding another.';
    if (savedB || savedTakes.length || fromURL.b || droppedB || encodePair || batch ||
        packetOnly.b || (recordings.b && !stopped) || !prior.length || files.b!==localFiles.b ||
        !prior.every(f=>f instanceof File && /\.(mp4|mov)$/i.test(f.name) && !isTransportPreview(f)) ||
        (variants.length && variants[activeVariant]?.file!==localFiles.b))
        return 'Cannot keep this B in the take list. Save it first and open a local MP4 or MOV on B.';
    return '';
}
function quickBTakeCount(file) {
    if (quickBRecall) return variants.length;
    return activeVariant<0 && nativePrograms.b===selected.b && originalSizes.has(file) ? 1 : 0;
}
function appendMacReview(file, label, recall=null) {
    function append(movie,cue,label) {
        const i=variants.length, title=(i+1)+' · '+label;
        const option=new Option(title,String(i));
        option.title=movie.name;
        $('variant').add(option);
        variants.push({file:movie,cue,id:++selectionId,title,option});
    }
    if (!variants.length) append(localFiles.b,$('start-b').value,localFiles.b.name);
    if (recall && activeVariant<0) activeVariant=0;
    append(file,'0',label);
    quickBRecall=recall;
    show('variant-switch',true);
    // The native owner granted this selection at commit. Later selections
    // must renew that grant in restoreVariant before touching either deck.
    void switchVariant(variants.length-1,false,true);
}

function selectLocal(side, file,disk=null,savedMovie=false,restored=null) {
    if (desktop) {
        const recalledOriginal=side==='b' && (restored===true || (currentTake?.original?.stopped &&
            restored?.selected===true && restored.transportProgram===true && restored.stoppedProgram)) &&
            currentTake?.original?.file===file &&
            currentTake?.original?.generation===deckId.b;
        if (!disk && !recalledOriginal && !(side==='b' && savedMovie && acceptedDeliveries.has(file))) clearSavedTakes();
        $('scan-'+side).value = 'off';
        $('range-'+side).value = 'auto';
        $('crop-'+side).value = '0,0,0,0';
        if (side==='a' || isTransportPreview(file)) $('picture-on').checked=false;
    }
    $('pick-'+side).querySelector('.tape-thumb')?.remove();
    if (side==='a' && (localFiles.a || !file)) deliveryEditor?.reset();
    if (!desktop && $('format-view')?.dataset.side===side) bindStreamDownload(null);
    localFiles[side]=file instanceof File ? file : null;
    retainedSchedule=scheduleForTakes();
    vmaf.changed();
    if (side==='a') {
        encodePair=null;
        invalidateComparisons();
    }
    if (!desktop) return;
    if (side==='b' && droppedB) file = null;
    if (side==='b' && disk) {
        nativePrograms.b=null;
        selected.b=Promise.resolve(true);
        return;
    }
    if (acceptedRecordings.delete(file) || (side==='b' && acceptedDeliveries.delete(file))) {
        nativePrograms[side]=null;
        selected[side]=Promise.resolve(true);
        return;
    }
    if (side==='b' && restored?.originalTS && transportReviews.has(file)) {
        nativePrograms.b=null;
        selected.b=Promise.resolve(true);
        rememberOriginal(selected.b,file,restored);
        return;
    }
    const details = file ? {name:file.name, size:file.size, modified:file.lastModified} : {};
    if (file && side==='b' && activeVariant>=0) details.slot=activeVariant;
    nativePrograms[side]=null;
    const grant=(restored?Promise.resolve(restored):desktop.postMessage({op:'select',side,...details})).then(reply=>{
        if (reply===true) return true;
        const token=pickedAV1Token(reply,file);
        if (token) {
            if (selected[side]!==grant || localFiles[side]!==file) return false;
            if (side==='b') {
                pickedAV1Grants.set(grant,{file,token});
                sync();
            }
            return true;
        }
        if (reply?.selected!==true || reply.transportProgram!==true) return false;
        if (file && selected[side]===grant && localFiles[side]===file) {
            nativePrograms[side]=grant;
            if (side==='b' && typeof reply.stoppedProgram==='string' && reply.stoppedProgram)
                stoppedSelections.set(grant,{file,token:reply.stoppedProgram});
            if (typeof reply.originalTS==='string' && reply.originalTS &&
                Number.isSafeInteger(reply.originalSize) && reply.originalSize>0)
                rememberOriginal(grant,file,reply);
            sync();
            if (task?.comparing && queueVmaf.checked && !queueVmaf.disabled) {
                dismissQuality();
                vmaf.queue(true);
            }
        }
        return true;
    }).catch(()=>false);
    selected[side]=grant;
}
async function nativeRequest(signal, data) {
    check(signal);
    let timer, abort;
    try {
        return await Promise.race([desktop.postMessage(data), new Promise((_,reject)=>{
            abort = () => reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
            const programPicker=data.op==='demoSource' && ['spts','mpts'].includes(data.kind);
            timer = setTimeout(()=>reject(new ClipError('The Mac decoder stopped responding. Try the clip again.')),data.op==='scanOpen' || programPicker ? 300000 : 30000);
        })]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
    }
}

// Read in batches under backpressure. The caller receives a complete deck or
// nothing. Use the existing preview and overview limits even for long clips.
async function macClip(side, file, mime, startUs, expected, signal, pairedScan, picture) {
    const id = side.toUpperCase(), scan = scanMode(side);
    const requested = !!picture || pairedScan || scan !== 'off';
    if (!await selected[side] || mime==='video/webm') {
        if (requested) throw new ClipError(id+' · Use Choose file with a local MOV, MP4 or a supported TS program for field processing.');
        return null;
    }
    const ask = (op, options) => nativeRequest(signal,{op,side,...options});
    let info;
    try { info = await ask('inspect'); }
    catch (error) {
        check(signal);
        if (error instanceof ClipError) throw error;
        if (requested) throw new ClipError(id+' · The Mac reader could not inspect this clip for field processing.');
        return null;
    }
    const {durationUs,width,height} = info;
    if (startUs>=durationUs) throw new ClipError(id+' · Choose a start before the end of the video.');
    const span = $('span-seconds').valueAsNumber;
    const endUs = Number.isFinite(span) ? Math.min(durationUs,startUs+Math.round(span*1e6)) : durationUs;
    if (!Number.isSafeInteger(endUs) || endUs<=startUs) throw new ClipError(id+' · Choose a longer analysis range.');
    let aspect = width/height;
    const shape = expected && Math.abs(aspect/expected-1)<=.015 ? expected : aspect;
    const estimate = Math.ceil((endUs-startUs)*60/1e6);
    let [w,h] = grid(shape, Math.max(1024*Math.max(shape,1/shape),
        Math.min(PREVIEW_PIXELS, DECK_PIXELS / Math.max(1,estimate))));
    let capacity = Math.min(OVERVIEW_LIMIT, Math.floor(DECK_PIXELS/(w*h)));
    const samples = [];
    const truncated = startUs>0 || endUs<durationUs;
    let bucketUs=0, previous=-1, decoded=0;
    const bucket = t => Math.floor((t-startUs)/bucketUs);
    display('help','Mac decoder · You can switch apps');
    const options = {startUs,endUs,width:w,height:h};
    let prepared;
    if (requested) {
        display('placeholder',(picture?'Preparing pictures on ':'Preparing fields on ')+id+'…');
        display('help','Checking scan flags and timestamps on this Mac.');
        try {
            if (picture) options.picture=picture;
            prepared = await ask('scanOpen',{...options,scan});
            if (picture) {
                const {target,preview,summary}=prepared?.picture || {};
                const valid=(v,limit)=>Array.isArray(v) && v.length===2 &&
                    v.every(n=>Number.isInteger(n) && n>=32 && n<=limit);
                if (!valid(target,4096) || !valid(preview,480) || preview[0]*preview[1]>PREVIEW_PIXELS ||
                    (picture.target.length && picture.target.some((n,i)=>n!==target[i])) || typeof summary!=='string')
                    throw Error('Could not verify the prepared picture size.');
                [w,h]=preview;
                aspect=target[0]/target[1];
                capacity=Math.min(OVERVIEW_LIMIT,Math.floor(DECK_PIXELS/(w*h)));
            }
            if (typeof prepared?.active!=='boolean' || (scan==='off' && prepared.active) ||
                !/^[1-9]\d*\/[1-9]\d*$/.test(prepared.timeBase) || typeof prepared.override!=='boolean')
                throw Error('The decoder did not return a verified field clock.');
        } catch (error) {
            check(signal);
            throw new ClipError(id+' · '+String(error?.message || error || 'Field preparation failed.').slice(0,240));
        }
    }
    try {
        if (!prepared) await ask('open',options);
        for (;;) {
            const {frames,done} = await ask('pull');
            check(signal);
            if (!done && !frames.length) throw Error('No progress');
            for (const {us,pixels,sourcePts,field,sourceIndex} of frames) {
                if (!Number.isSafeInteger(us) || us<=previous || us<startUs || us>=endUs)
                    throw Error('Invalid source clock');
                previous=us;
                decoded++;
                if (bucketUs && samples.length && bucket(us)===bucket(samples.at(-1).timeUs)) continue;
                if (samples.length>=capacity) {
                    bucketUs=Math.max(bucketUs*2,Math.ceil((endUs-startUs)/capacity),1);
                    let n=0;
                    for (const row of samples) {
                        if (!n || bucket(row.timeUs)!==bucket(samples[n-1].timeUs)) samples[n++]=row;
                    }
                    samples.length=n;
                    if (n && bucket(us)===bucket(samples[n-1].timeUs)) continue;
                }
                const raw = atob(pixels);
                if (raw.length!==w*h*4 || samples.length>=capacity) throw Error('Invalid preview');
                const bytes = new Uint8ClampedArray(raw.length);
                for(let k=0;k<raw.length;k++) bytes[k]=raw.charCodeAt(k);
                const sample = {timeUs:us,interrupted:false,image:new ImageData(bytes,w,h)};
                if (prepared) {
                    if (!Number.isSafeInteger(sourcePts) || !Number.isSafeInteger(sourceIndex) ||
                        sourceIndex<0 || (prepared.active ? !['top','bottom'].includes(field) : field!=null)) throw Error('Invalid source field');
                    sample.origin = {sourcePts,sourceIndex,field};
                }
                samples.push(sample);
            }
            display('placeholder','Reading '+id+' · '+Math.floor((previous-startUs)*100/(endUs-startUs))+'%');
            display('help',decoded+' decoded pictures · You can switch apps');
            if (done) break;
        }
    } catch (error) {
        check(signal);
        if (error instanceof ClipError) throw error;
        // Never substitute an incomplete native batch or change clocks midway.
        if (requested || decoded) throw new ClipError(id+' · The Mac decoder could not finish. No partial result was used.');
        return null;
    }
    if (samples.length<3) throw new ClipError(id+' · Fewer than three pictures in this range. Choose a longer excerpt.');
    const metadata = {width,height,duration:durationUs/1e6,analysisDuration:(endUs-startUs)/1e6,
        overview:!!bucketUs,mime,bytes:file.size,remote:false,seek:false,decoded,retained:samples.length};
    if (picture) metadata.picture = prepared.picture;
    if (requested) metadata.scan = {mode:scan,active:prepared.active,timeBase:prepared.timeBase,override:prepared.override};
    return {samples,metadata,aspect,startUs,durationUs,truncated,partial:false,skipped:false,missed:false,seek:false};
}

// One local reference, held only while A stays selected. Keep the File identity
// as well as its possibly MIME-corrected Blob. A new comparison still
// reads B even if this selection has a completed report on another slot.
let referenceSelection = null;
function scanMode(side) {
    return desktop && !fromURL[side] ? $('scan-'+side).value || 'off' : 'off';
}
function pictureEnabled() {
    return !!desktop && !!$('picture-on')?.checked;
}
function pictureOptions(side, reference) {
    const target=$('picture-target').value==='custom' ?
        [$('picture-width').valueAsNumber,$('picture-height').valueAsNumber] : reference || [];
    return {target,range:$('range-'+side).value,kernel:$('picture-kernel').value,
        crop:$('crop-'+side).value.split(',').map(v=>/^\d{1,4}$/.test(v.trim())?Number(v):null)};
}
function pictureKey() {
    return pictureEnabled() ? JSON.stringify(sides.map(side=>pictureOptions(side))) : null;
}
const REFERENCE_BYTES = 64 * 1024 * 1024;
function referenceKey(start, inspect, mime, job, pairedScan) {
    if (!referenceSelection || fromURL.a || fromURL.b || job.demo ||
        (trustedPreview && $('avc-control').checked) || (desktop && !job.nativeJob)) return null;
    const span = $('span-seconds').valueAsNumber;
    return {file:referenceSelection.file, blob:files.a, start, inspect, mime, pairedScan, scan:scanMode('a'),
        picture:pictureEnabled() ? JSON.stringify(pictureOptions('a')) : null,
        span:Number.isFinite(span) ? Math.round(span * 1e6) : null, native:!!job.nativeJob};
}
async function takeReference(key, signal) {
    const saved = referenceSelection?.saved;
    // Return ownership to the current job. A miss or failed job drops the slot.
    if (referenceSelection) referenceSelection.saved = null;
    if (!saved || !key || !Object.keys(key).every(k => saved.key[k] === key[k])) return null;
    if (key.native) {
        let current;
        try { current = await nativeRequest(signal,{op:'current',side:'a'}); }
        catch { check(signal); return null; }
        check(signal);
        if (current !== true) return null;
    }
    saved.clip.metadata.reused = true;
    return saved.clip;
}
function retainReference(key, clip, signal, job) {
    if (!key || !clip || clip.partial || clip.skipped || clip.missed || clip.seek ||
        clip.samples.length < 3 || clip.samples.length > OVERVIEW_LIMIT) return;
    const m = clip.metadata;
    if (m.remote || m.overview || m.avc || m.avcFallback || m.countMismatch || m.uncertainTail ||
        m.callbackMisses || m.dropped || m.clockCorrections || m.clockRestart ||
        (key.native && m.decoded !== clip.samples.length)) return;
    let bytes = 0;
    for (const {image,interrupted} of clip.samples) {
        if (interrupted || !image.data.byteLength || (bytes += image.data.buffer.byteLength) > REFERENCE_BYTES) return;
    }
    // The B-dependent resize replaces sample.image. Share read-only pixels,
    // but store independent sample wrappers before any thinning or resizing.
    const snapshot = {...clip, metadata:{...m}, samples:clip.samples.map(s => ({...s}))};
    const selection = referenceSelection;
    job.commitReference = () => {
        if (!signal.aborted && selection && selection === referenceSelection && files.a === key.blob)
            selection.saved = {key, clip:snapshot};
    };
}

// WebKit may stop presenting video while this Space is offscreen. A Mac
// playback fallback gets an independent signal per attempt. Discard that
// attempt, keep any completed deck, and wait without a decoder or timer.
// A native read, the matcher and an ordinary browser tab keep their own rules.
async function captureVisible(signal, id, read) {
    if (!desktop) return read(signal);
    for (;;) {
        check(signal);
        if (document.hidden) {
            display('placeholder', 'Waiting for the window · ' + id);
            display('help', 'This deck needs visible playback. It will restart automatically.');
            status('Waiting for VideoBench to return. Cancel stops this comparison.');
            await new Promise((resolve,reject) => {
                function change() {
                    if (document.hidden && !signal.aborted) return;
                    document.removeEventListener('visibilitychange',change);
                    signal.removeEventListener('abort',change);
                    if (signal.aborted) reject(signal.reason);
                    else resolve();
                }
                document.addEventListener('visibilitychange',change);
                signal.addEventListener('abort',change);
                change();
            });
            continue;
        }
        const attempt = new AbortController();
        const hidden = new Error('Playback left the visible Space');
        function hide() { if (document.hidden) attempt.abort(hidden); }
        function stop() { attempt.abort(signal.reason); }
        signal.addEventListener('abort',stop);
        document.addEventListener('visibilitychange',hide);
        try {
            const clip = await read(attempt.signal);
            check(attempt.signal);
            return clip;
        } catch (error) {
            check(signal);
            if (error !== hidden) throw error;
        } finally {
            signal.removeEventListener('abort',stop);
            document.removeEventListener('visibilitychange',hide);
        }
    }
}

// Associate only the two File objects from a verified TapeDeck export. A
// replaced deck or a similarly named manual selection is a different pair.
const queuePairs=new WeakMap();
// A newly encoded copy on either deck is eligible for direct decoding.
// This identifies the input path only. Every picture still needs a match.
const privateMPEG2Files=new WeakSet();
const localEncodes=new WeakMap();
const hasLocalCopy=side=>localEncodes.get(localFiles[side==='a'?'b':'a'])===deckId[side];
// Playback may tone-map dark HLG pictures before the matcher sees them.
// Probe only eligible local MP4 metadata. A stalled read, missing module or
// unknown profile must leave both decks on the ordinary playback path.
async function hlgPreviewPair(a,b,signal) {
    if (![a,b].every(f=>f.size>=3*188 && (f.type==='video/mp4' || /\.mp4$/i.test(f.name)))) return;
    const probe=new AbortController();
    const cancel=()=>probe.abort();
    signal.addEventListener('abort',cancel,{once:true});
    let timer;
    try {
        check(signal);
        const stopped=new Promise(resolve=>{
            probe.signal.addEventListener('abort',()=>resolve(),{once:true});
            timer=setTimeout(cancel,2000);
        });
        const counts=async()=>{
            const {hlgPreviewCount}=await import('./quick-encode.js?v=studio1815');
            const left=await hlgPreviewCount(a,probe.signal);
            if (!left) return;
            const right=await hlgPreviewCount(b,probe.signal);
            if (right) return {a:left,b:right};
        };
        return await Promise.race([counts(),stopped]);
    } catch {
        // Unrecognized or unsupported metadata is not a playback error.
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
        cancel();
        check(signal);
    }
}
// One I420 frame at a time from the report worker. For a verified AV1
// encode it uses WebCodecs. Otherwise use the local FFmpeg reader.
// Neither uses an HTML video clock, intermediate movie or external media URL.
async function tsPreview(file,{startUs=0,span=null,expected,verifyStart,signal=new AbortController().signal,progress,queue=false,movie=false,mime,hlgCount,transportReference,framing,av1Times,onPicture,allowTSPrefix=false,pixelBudget=DECK_PIXELS}={}) {
    check(signal);
    if (!(file instanceof File) || file.size<3*188 || file.size>EQUALITY_BYTES)
        throw new ClipError('Choose one local TS recording up to 256 MiB.');
    if (!queue && !movie) {
        const head=new Uint8Array(await file.slice(0,3*188).arrayBuffer());
        check(signal);
        if (file.size%188 || ![0,188,376].every(i=>head[i]===0x47))
            throw new ClipError('Choose a complete recording with 188-byte TS packets.');
    }
    const endUs=span==null ? Infinity : startUs+Math.round(span*1e6);
    if (!Number.isSafeInteger(startUs) || startUs<0 ||
        (span!=null && (!Number.isSafeInteger(endUs) || endUs<=startUs)))
        throw new ClipError('Choose a valid TS start and analysis length.');

    // FFmpeg box-filters large frames first. Average the available I420
    // cells into a limited-range preview, even without VideoFrame.
    function render({width:w,height:h,bytes,hlg,sd43},width,height) {
        const image=new ImageData(width,height), rgba=image.data, size=w*h;
        let p=0;
        for (let y=0;y<height;y++) {
            const top=Math.floor(y*h/height), bottom=Math.max(top+1,Math.floor((y+1)*h/height));
            for (let x=0;x<width;x++) {
                const left=Math.floor(x*w/width), right=Math.max(left+1,Math.floor((x+1)*w/width));
                let luma=0,u=0,v=0;
                for (let row=top;row<bottom;row++) for (let col=left;col<right;col++) {
                    const chroma=size+(row>>1)*(w>>1)+(col>>1);
                    luma+=bytes[row*w+col];
                    u+=bytes[chroma];
                    v+=bytes[chroma+size/4];
                }
                const n=(right-left)*(bottom-top), level=(luma/n-16)*255/219;
                u=u/n-128;
                v=v/n-128;
                // BT.2020 non-constant luminance for HLG. This preview
                // shows signal levels, without an HDR display transform.
                // The 4:3 MPEG-2 preview requires verified limited SMPTE 170M.
                rgba[p++]=level+(sd43?1.402:hlg?1.678674:1.792741)*v;
                rgba[p++]=level-(sd43 ? .344136:hlg ? .187326:.213249)*u-(sd43 ? .714136:hlg ? .650424:.532909)*v;
                rgba[p++]=level+(sd43?1.772:hlg?2.141772:2.112402)*u;
                rgba[p++]=255;
            }
        }
        return image;
    }
    const worker=new Worker(new URL('./engine/quality-worker.js?v=studio1815',import.meta.url),{type:'module'});
    async function pull(request) {
        let stop,timer;
        try {
            return await new Promise((resolve,reject)=>{
                const failed=()=>reject(new ClipError('The local TS decoder stopped. Try a shorter recording.'));
                stop=()=>reject(signal.reason);
                timer=setTimeout(failed,DECK_LIMIT);
                signal.addEventListener('abort',stop,{once:true});
                worker.onerror=worker.onmessageerror=failed;
                worker.onmessage=({data})=>data.error ? reject(new ClipError(data.error)) : resolve(data);
                try { worker.postMessage(request); } catch { failed(); }
            });
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort',stop);
            worker.onmessage=worker.onerror=worker.onmessageerror=null;
        }
    }
    try {
        const tsMonitor=!movie && !queue && !verifyStart;
        let frame=await pull({tsPreview:file,movie,av1Times,tsMonitor});
        const sd43=frame.sd43;
        if (sd43 && (!tsMonitor || frame.sourceWidth!==720 || frame.sourceHeight!==480 || frame.assumed || frame.hlg))
            throw new ClipError('Could not verify the 4:3 MPEG-2 preview.');
        const {sourceWidth:width,sourceHeight:height,originUs,hlg}=frame;
        if (![width,height].every(n=>Number.isInteger(n) && n>=180 && n<=3840) ||
            !Number.isSafeInteger(originUs) || width/height>4 || width/height<.25)
            throw new ClipError('The TS decoder did not return a supported video clock and size.');
        if (verifyStart && (width!==verifyStart.width || height!==verifyStart.height))
            throw new ClipError('The decoded TS picture size differs from the selected output.');
        let area;
        if (framing) {
            const {activePicture}=await import('./quick-encode.js?v=studio1815');
            area=activePicture(framing.rect,framing.a.width,framing.a.height,width,height);
        }
        const aspect=sd43?4/3:area?area.width/area.height:width/height;
        const shape=expected && Math.abs(aspect/expected-1)<=.015 ? expected : aspect;
        // Reserve a stable grid up front on phones. An inaccurate count hint
        // never changes the timestamps or caps the actual number of pictures.
        const slots=movie ? Math.min(4096,Math.max(1,framing?.count || frame.hint || 4096)) : 1;
        // A TS may have no frame-count hint while its MP4 copy has one. For
        // equal source sizes, sample both directly on A's bounded grid. A
        // second, canvas-only resize of B would distort preview PSNR.
        const shared=transportReference?.metadata.width===width && transportReference.metadata.height===height
            ? transportReference.samples[0].image : null;
        // Keep the monitor at exact display aspect even after budget reduction.
        const previewGrid=pixels=>{
            if (!sd43 || shape!==aspect) return grid(shape,pixels);
            const n=Math.floor(Math.sqrt(pixels/12));
            return [4*n,3*n];
        };
        const [w,h]=shared ? [shared.width,shared.height] : previewGrid(Math.min(PREVIEW_PIXELS,pixelBudget/slots));
        const samples=[];
        let previous=-1, lastStep=0, decoded=0, assumed709=false, reduced, stoppedEarly=false;
        while (!frame.end) {
            check(signal);
            const {us:timeUs,bytes,width:fw,height:fh}=frame;
            if (++decoded>4096 || !Number.isSafeInteger(timeUs) || timeUs>=300000000 ||
                (decoded===1 ? timeUs!==0 : timeUs-previous<8332) || originUs!==frame.originUs)
                throw new ClipError('Choose a TS clip with increasing timestamps, up to 4,096 pictures and five minutes.');
            if (sd43!==frame.sd43 || width!==frame.sourceWidth || height!==frame.sourceHeight || fw*height!==fh*width ||
                !(bytes instanceof Uint8Array) || bytes.length!==fw*fh*3/2)
                throw new ClipError('The TS picture format changed during decoding.');
            if (hlgCount && (frame.hlg!==true || frame.assumed || decoded>hlgCount))
                throw new ClipError('The decoder could not confirm the HLG track.');
            if (frame.hlg && !movie) throw new ClipError('Use an SDR recording for preview. Check matched HLG recordings in VMAF.');
            if (movie && (frame.hlg!==hlg || !(frame.thumbnail instanceof Uint8Array) || frame.thumbnail.length!==3072))
                throw new ClipError('The local decoder could not verify this picture.');
            assumed709 ||= frame.assumed;
            if (decoded>1) lastStep=timeUs-previous;
            previous=timeUs;
            // Play B needs at least three pictures. Check its actual decoder
            // without drawing, starting a monitor or retaining any samples.
            if (verifyStart && decoded===3) return;
            if (timeUs>=endUs) break;
            if (movie && onPicture) await onPicture(frame);
            else if (!verifyStart && timeUs>=startUs) {
                // TS has no reliable count hint. Retain every PTS. If needed,
                // shrink the old and new pictures identically for 4,096 slots.
                if (!reduced && (samples.length+1)*w*h>pixelBudget) {
                    const [rw,rh]=previewGrid(pixelBudget/4096);
                    const src=canvas(w,h), dst=canvas(rw,rh);
                    reduced=image=>{
                        src.putImageData(image,0,0);
                        dst.drawImage(src.canvas,0,0,rw,rh);
                        return dst.getImageData(0,0,rw,rh);
                    };
                    for (const [i,row] of samples.entries()) {
                        if (!(i%64)) { await new Promise(r=>setTimeout(r,0)); check(signal); }
                        row.image=reduced(row.image);
                    }
                }
                if (area && (fw!==width || fh!==height)) throw new ClipError('Use the full decoded frame for this encode.');
                const image=render(area?{...frame,width:area.width,height:area.height,bytes:area.extract(bytes)}:frame,w,h);
                const row={timeUs,interrupted:false,image:reduced ? reduced(image) : image};
                if (movie) row.thumbnail=frame.thumbnail;
                samples.push(row);
            }
            if (decoded%24===1) progress?.(decoded,timeUs);
            check(signal);
            try {
                frame=await pull({next:true});
            } catch (error) {
                check(signal);
                // Explicit one-deck Play can show pictures already returned by
                // the strict TS decoder. Never repair packets or skip ahead.
                if (!allowTSPrefix || movie || queue || verifyStart || samples.length<3 ||
                    !(error instanceof ClipError) || error.message!=='The decoder could not read a complete video sequence.')
                    throw error;
                stoppedEarly=true;
                break;
            }
        }
        check(signal);
        if (hlgCount && frame.end && decoded!==hlgCount)
            throw new ClipError('The decoded picture count differs from the HLG track.');
        if (movie && onPicture && frame.end) return;
        if (samples.length<3) throw new ClipError('Fewer than three TS pictures in this range. Choose a longer excerpt.');
        // The adapter supplies PTS, not the duration of the last frame. An
        // excerpt ends on the requested boundary. At EOF estimate its tail
        // from the final interval without modifying any observed timestamp.
        const durationUs=frame.end || stoppedEarly ? previous+lastStep : previous;
        const truncated=startUs>0 || !frame.end || endUs<durationUs;
        const metadata={width,height,originUs,...(movie?{fileDecode:true,hlg}:queue?{queue:true}:{ts:true}),assumed709,durationEstimated:true,
            duration:durationUs/1e6,analysisDuration:(Math.min(endUs,durationUs)-startUs)/1e6,
            mime:movie?mime:queue?'video/mp4':'video/mp2t',bytes:file.size,remote:false,seek:false,overview:false,
            decoded,retained:samples.length};
        // Even a selected end beyond EOF is an explicit interval for audio.
        if (sd43) metadata.sd43=true;
        if (area) metadata.encoderRectangle=framing.rect;
        if (movie && frame.end && startUs===0 && span==null) metadata.wholeMovie=true;
        if (stoppedEarly) metadata.tsStopped=true;
        return {samples,metadata,aspect,startUs,durationUs,truncated,partial:stoppedEarly,skipped:false,missed:false,seek:false};
    } finally { worker.terminate(); }
}

function appleMovieB() {
    return !desktop && !fromURL.b && !recordings.b && files.b===localFiles.b && appleMoviePreviews.has(localFiles.b);
}

function catalystSourceB() {
    const file=localFiles.b;
    return file instanceof File && files.b===file && !fromURL.b && !recordings.b &&
        !deckOccupied('a') && catalystFileDecoder() ? file : null;
}

async function localClips(signal, starts, inspect, job = {}, playbackOnly=false,encoded) {
    const clips = [];
    let key;
    let identical = false;
    const fit=pictureEnabled();
    const decks=sides.includes(inspect) ? [inspect] : sides;
    if (fit && (!job.nativeJob || decks.some(s=>fromURL[s] || isTransportPreview(files[s]))))
        throw new ClipError('Use Choose file with local original videos for Size & luma.');
    const pairedScan=!!job.nativeJob && !inspect && sides.some(side=>scanMode(side)!=='off');
    if (pairedScan && sides.some(side=>fromURL[side]))
        throw new ClipError('Choose local files on both decks to compare fields, or inspect the decks separately.');
    // MP4 sample duration can end at the final PTS. Mixing the playback
    // clock and a direct decoder then loses the tail and can mix color
    // conversions. Read both on bounded file clocks or retry both.
    // For a verified AV1 output require file clocks on both decks.
    const bounded=decks===sides && !playbackOnly && !desktop && sides.every(s=>!fromURL[s] &&
        localFiles[s] instanceof File && localFiles[s].size<=EQUALITY_BYTES && starts[s]<300000000);
    const queue=bounded && queuePairs.get(files.a)?.has(files.b);
    // Phone playback may skip different frames on each deck. Use the local
    // decoder for MOV and locally encoded comparisons, including rotated HLG.
    // On failure discard both partial clocks. Never combine unlike captures.
    // A selected TS and its new MP4 must use the same presentation clock
    // and picture sampling. Playback callbacks can miss 60 fps pictures.
    const transportCopy=bounded && ((recordings.b && activeSchedule()) ||
        sides.some(side=>recordings[side]?.video===localFiles[side] && hasLocalCopy(side)));
    const eligible=bounded && !queue && !inspect && ((!recordings.a && !recordings.b) || transportCopy) &&
        !(trustedPreview && $('avc-control').checked);
    // A local MP4 restored from TapeDeck has no recording association.
    // In the embedded Apple player the playback clock can stall even after
    // reopening the exact bytes. Keep both decks on the bounded file path.
    const appMovies=eligible && nativeNotes && sides.every(side=>
        localFiles[side].type==='video/mp4' || /\.(mp4|m4v)$/i.test(localFiles[side].name));
    const direct=appMovies || (eligible && sides.some(side=>
            reelFiles.has(localFiles[side]) || localEncodes.has(localFiles[side]) || localFiles[side].type==='video/quicktime' || /\.(mov|qt)$/i.test(localFiles[side].name)));
    // Reopening a saved AV1 MP4 may have lost its in-memory receipt.
    // A real AV1 sample table selects the file decoder, never a guessed
    // pairing. A reimport still needs normal independent picture matching.
    let importedAV1=false;
    if (!direct && eligible && sides.every(k=>localFiles[k].type==='video/mp4' || /\.mp4$/i.test(localFiles[k].name))) {
        const {readTrack}=await import('./engine/avc-clock.js?v=studio1815');
        for (const side of ['b','a']) {
            check(signal);
            try { await readTrack(localFiles[side],signal,'av01'); importedAV1=true; break; }
            catch { check(signal); }
        }
    }
    const hlgPair=eligible && !direct && !importedAV1 && await hlgPreviewPair(localFiles.a,localFiles.b,signal);
    check(signal);
    const soloB=!playbackOnly && inspect==='b' && job.playDeck==='b';
    const catalystSource=soloB && !!catalystSourcePreviews.get(catalystSourceB());
    const soloApple=soloB && (catalystSource || appleMovieB());
    const movie=direct || importedAV1 || !!hlgPair || soloApple;
    for (const side of sides) {
        const id = side.toUpperCase();
        if (!decks.includes(side)) { clips.push(null); continue; }
        const file = soloApple && !catalystSource ? playableFile(localFiles.b) : movie ? localFiles[side] : files[side];
        if (!file) { clips.push(null); continue; }
        display('placeholder', 'Opening ' + id + '…');
        display('help', job.background ? 'Checking local video…' : 'Keep this tab visible');
        compareLamps('Reading deck '+id);
        status('Checking clip ' + id + '…');
        const isTS=!desktop && !fromURL[side] && recordings[side]?.video===file;
        const mime=isTS?'video/mp2t':await readHeader(file, id, signal);
        check(signal);
        if (!isTS && !queue && !movie && file.type !== mime) files[side] = file.slice(0, file.size, mime);
        // An explicit deck recheck reads fresh samples and leaves the comparison cache alone.
        if (side === 'a' && inspect!=='a' && referenceSelection && !queue && !movie && !playbackOnly) {
            key = referenceKey(starts.a, inspect, mime, job, pairedScan);
            const cached = await takeReference(key, signal);
            check(signal);
            if (cached) {
                clips.push(cached);
                continue;
            }
        }
        if (clips[0] && !fit && !sides.some(playbackProxy) && side === 'b' && scanMode('a') === scanMode('b') && starts.a === starts.b && files.a && files.a.size === files.b.size && !fromURL.a && !fromURL.b) {
            display('placeholder', 'Checking for identical files…');
            identical = await sameBytes(files.a, files.b, signal);
            check(signal);
            if (identical) {
                clips.push(clips[0]);
                break;
            }
        }
        if (isTS || queue || movie) {
            try {
                if (queue && mime!=='video/mp4') throw new ClipError('Use browser playback for this file.');
                if (hlgPair && mime!=='video/mp4') throw new ClipError('Expected an HLG MP4.');
                const clip=await tsPreview(file,{queue,movie,mime,hlgCount:hlgPair?.[side],
                    allowTSPrefix:isTS && inspect===side && job.playDeck===side,
                    av1Times:movie && side==='b' && encoded?.av1 && encoded===activeSchedule() &&
                        encoded.output===file ? encoded.times[1] : undefined,
                    framing:movie && side==='b' && clips[0] && encoded?.rectangle ?
                        {rect:encoded.rectangle,a:clips[0].metadata,count:encoded.times[1].length} : null,
                    transportReference:movie && transportCopy && side==='b' ? clips[0] : null,
                    startUs:starts[side],span:$('span-seconds').valueAsNumber || null,
                    expected:inspect ? undefined : clips[0]?.aspect, signal,
                    progress:(n,us)=>{
                        display('placeholder',(movie?'Decoding file ':queue?'Decoding tape ':'Decoding TS ')+id+' · '+n+' pictures');
                        display('help',(us/1e6).toFixed(1)+' s · Local decoder');
                    }});
                check(signal);
                if (catalystSource) clip.metadata.catalystSource=true;
                if (movie && isTS) clip.metadata.ts=true;
                if (movie && side==='b' && clips[0] && clip.metadata.hlg!==clips[0].metadata.hlg)
                    throw new ClipError('The two files use different transfer functions.');
                clips.push(clip);
                continue;
            } catch (error) {
                check(signal);
                if (isTS && privateMPEG2Files.has(file)) {
                    const detail=error instanceof ClipError ? error.message : 'The local decoder could not open this video.';
                    throw new ClipError(id+' · MPEG-2 preview unavailable. '+detail+' The TS file and packet analysis remain available.');
                }
                if (soloApple || (movie && (encoded?.av1 || importedAV1))) throw new ClipError(id+' · '+error.message);
                if (queue || (movie && !transportCopy)) {
                    clips.length=0;
                    display('help','Switching both decks to browser playback…');
                    const fallback=await localClips(signal,starts,inspect,job,true);
                    fallback.metadata[0].fileFallback=queue ?
                        'TapeDeck could not use the local decoder for '+id+'. Missing color tags can cause playback to render the same picture differently.' :
                        id+' · '+(error instanceof ClipError ? error.message.replace(/TS /g,'file ') : 'The local decoder stopped.');
                    return fallback;
                }
                throw new ClipError(id+' · '+error.message);
            }
        }
        if (job.nativeJob && !fromURL[side]) {
            const picture=fit ? pictureOptions(side,clips[0]?.metadata.picture?.target) : null;
            if (picture && (picture.crop.length!==4 || picture.crop.some(n=>!Number.isInteger(n) || n%2)))
                throw new ClipError(id+' · Enter four even crop margins, such as 0,0,0,0.');
            if (picture?.target.some(n=>!Number.isInteger(n) || n%2 || n<32 || n>4096))
                throw new ClipError('Choose even target dimensions between 32 and 4096 pixels in Cadence.');
            const clip = await macClip(side,file,mime,starts[side],inspect ? undefined : clips[0]?.aspect,signal,pairedScan,picture);
            check(signal);
            if (clip) {
                clips.push(clip);
                continue;
            }
            display('help', id+' · Playback decoder. If hidden, this deck restarts when you return.');
        }
        // Keep the preview request attached to this deck through slow retries
        // and seek fallback. No sample or clock is carried across attempts.
        const preview = !playbackOnly && trustedPreview && $('avc-control').checked && !fromURL[side] &&
            mime === 'video/mp4' && file.size <= 256*1024*1024 ? {attempted:false} : null;
        for (const seek of [false, true]) {
            if (seek) {
                status('Playback stalled on ' + id + '. Sampling that deck by time…');
                display('placeholder', 'Sampling ' + id + '…');
                display('help', 'Approximate timing · up to 10 samples/s');
            }
            try {
                const onePass = rate => captureVisible(signal, id, attemptSignal =>
                    capture(file, mime, id, fromURL[side], attemptSignal, inspect ? undefined : clips[0]?.aspect, seek,
                    (time, duration, count, trimmed) => {
                        compareLamps('Reading deck '+id, time / duration);
                        display('placeholder', (seek ? 'Sampling ' : 'Reading ') + id + ' · ' +
                            Math.floor(time * 100 / duration) + '%');
                        display('help', (trimmed ? 'Excerpt · ' : '') + time.toFixed(1) + ' / ' +
                            duration.toFixed(1) + ' s · ' + count + (desktop ? ' samples · visible playback' : ' samples · keep this tab visible'));
                    }, starts[side], rate, preview));
                async function attempt(rate) {
                    try { return await onePass(rate); }
                    catch (e) {
                        if (!(e instanceof RetryPlayback)) throw e;
                        check(signal);
                        return onePass(rate);
                    }
                }
                async function read(rate) {
                    try { return await attempt(rate); }
                    catch (e) {
                        if (rate !== .5 || !(e instanceof RetryClock)) throw e;
                        check(signal);
                        status('Checking ' + id + ' again after a playback clock jump…');
                        const fresh = await attempt(.25);
                        if (!improvesCapture(e, fresh)) throw e;
                        fresh.metadata.clockRestart = true;
                        return fresh;
                    }
                }
                let clip = await read(.5);
                // A short URL clip is already a local Blob. Retry without a new network request.
                // Retry only that deck, once, and never merge clocks or frames.
                if (!clip.metadata.clockRestart && clip.missed && !seek && !clip.truncated && !clip.partial &&
                    clip.durationUs <= 2500000 && clip.samples.length <= 60) {
                    check(signal);
                    status('Retrying ' + id + ' at quarter speed after missed pictures…');
                    try {
                        const next = await read(.25);
                        if (improvesCapture(clip, next)) clip = next;
                    } catch (e) {
                        check(signal);
                        if (!(e instanceof RetryPreview || e instanceof ClipError)) throw e;
                    }
                }
                clips.push(clip);
                break;
            } catch (e) {
                check(signal);
                if (seek || !(e instanceof RetryPreview)) throw e;
            }
        }
    }
    if (!clips.some(c => c?.partial)) retainReference(key, clips[0], signal, job);
    const seek = clips.some(clip => clip?.seek);
    const mismatch = clips.every(Boolean) && Math.abs(clips[1].aspect / clips[0].aspect - 1) > .015;
    const sequences = clips.map(clip => !clip ? [] : seek && !clip.seek && !inspect && !mismatch
        ? sparse(clip.samples, clip.startUs, clip.metadata.analysisDuration) : clip.samples);
    const reason = inspect ? 'Independent inspection' : mismatch ? 'Different aspect ratios' :
        sequences.some(samples => samples.length < 3) ? 'Too few shared samples' : '';
    // Different clip durations can choose different preview resolutions.
    // MSE and the wipe need the same pixels on both decks.
    if (!reason) {
        const images = sequences.map(seq => seq[0].image);
        const small = images[0].width <= images[1].width ? 0 : 1;
        const {width,height} = images[small], other = images[1-small];
        if (width !== other.width || height !== other.height) {
            const src = canvas(other.width,other.height), dst = canvas(width,height);
            for (const [i, sample] of sequences[1-small].entries()) {
                if (i % 64 === 0) { await new Promise(r => setTimeout(r,0)); check(signal); }
                src.putImageData(sample.image,0,0);
                dst.drawImage(src.canvas,0,0,width,height);
                sample.image = dst.getImageData(0,0,width,height);
            }
        }
    }
    return {seek, identical, sequences, reason, metadata:clips.map(c => c?.metadata), skipped:clips.map(c => !!c?.skipped),
            partial:clips.map(c => !!c?.partial), truncated:clips.map(c => !!c?.truncated)};
}
// A canvas may ignore imageSmoothingQuality and sample only a few pixels
// inside a thumbnail cell. Integrate all source pixels with integer weights.
// This affects the 32 x 32 matcher input only. Never touch displayed pictures.
function weights(size) {
    return Array.from({length:32}, (_,cell) => {
        const parts = [];
        for (let j=cell*size; j<(cell+1)*size;) {
            const i = Math.floor(j/32);
            const end = Math.min((i+1)*32, (cell+1)*size);
            parts.push([i,end-j]);
            j = end;
        }
        return parts;
    });
}
function packed(samples, startUs) {
    const {width, height} = samples[0].image;
    const xs = weights(width), ys = weights(height);
    const area = width*height;
    const rgb = new Uint8ClampedArray(32*32*4);
    return samples.map(({image, timeUs}) => {
        let k = 0;
        for (const rows of ys) for (const cols of xs) {
            let r = 0, g = 0, b = 0;
            for (const [y,h] of rows) for (const [x,w] of cols) {
                const j = 4*(y*width+x);
                r += image.data[j]*h*w;
                g += image.data[j+1]*h*w;
                b += image.data[j+2]*h*w;
            }
            rgb[k++] = Math.round(r/area);
            rgb[k++] = Math.round(g/area);
            rgb[k++] = Math.round(b/area);
            rgb[k++] = 255;
        }
        return {timeUs:timeUs - startUs, thumbnail:thumbnail(rgb)};
    });
}

// Own the middle of each window, retaining overlap for context on both
// sides of a seam. Use one relative clock for the two starts. Rebase only
// the WASM input, never the source clocks used for playback and CSV.
async function compareWindows(sequences, starts, signal, signatures=false, windowCoverage) {
    const times = sequences.map((seq,i) => seq.map(sample => sample.timeUs - starts[sides[i]]));
    let left = 0, owned = 0;
    const pairs = [], session = createSession();
    const lower = (ts, target) => {
        let lo = 0, hi = ts.length;
        while (lo < hi) {
            const mid = (lo+hi) >>> 1;
            if (ts[mid] < target) lo = mid+1;
            else hi = mid;
        }
        return lo;
    };
    try {
        while (true) {
            check(signal);
            const pos = times.map(ts => lower(ts, left));
            if (pos.some((n,i) => n >= times[i].length)) break;
            const edge = n => Math.min(left + Math.floor(60000000*n/MAX_FRAMES),
                ...times.map((ts,i) => ts[pos[i]+n] ?? Infinity));
            const end = edge(MAX_FRAMES);
            const last = times.every(ts => ts.at(-1) < end);
            const stop = last ? Infinity : edge(MAX_FRAMES-32);
            const chunks = sequences.map((seq,i) => seq.slice(pos[i],lower(times[i],end)));
            if (chunks.every(c => c.length)) {
                if (!signatures) display('help', 'Comparing from '+(owned/1e6).toFixed(2)+' s');
                const [a,b] = chunks.map((c,i) => signatures ?
                    c.map(s=>({timeUs:s.timeUs-starts[sides[i]]-left,thumbnail:s.thumbnail})) : packed(c,starts[sides[i]]+left));
                const aligned = await align(a,b,{signal,session});
                // Count each submitted sample once, including overlap used for
                // context. An empty window on either deck skips both inputs.
                windowCoverage?.forEach((mask,i)=>mask.fill(1,pos[i],pos[i]+chunks[i].length));
                for (const pair of aligned) {
                    const reference = pair.reference + pos[0], candidate = pair.candidate + pos[1];
                    const t = times[0][reference];
                    if (t < owned || t >= stop) continue;
                    if (pairs.length && candidate <= pairs.at(-1).candidate) continue;
                    pairs.push({...pair,reference,candidate});
                }
            }
            if (last) break;
            owned = stop;
            left = edge(MAX_FRAMES-64);
        }
        return pairs;
    } finally { session.close(); }
}

// A missed callback on each deck can put two different pictures next to
// each other. Withhold only a match disputed by a complete, uninterrupted
// four-pair run. Both outside pairs must agree and both alternative
// partners must have been absent from playback. Never merge two passes.
function disputedPlaybackPairs(indices,pairs,fresh,aligned) {
    return pairs.filter(({reference:r,candidate:c},i)=>{
        const lo=pairs[i-1],hi=pairs[i+1];
        if (lo?.reference!==r-1 || lo?.candidate!==c-1 ||
            hi?.reference!==r+1 || hi?.candidate!==c+1) return true;
        const [a,b]=indices, x=a[r-1], y=b[c-1];
        if (a[r+1]!==x+3 || b[c+1]!==y+3 ||
            !((a[r]===x+1 && b[c]===y+2) || (a[r]===x+2 && b[c]===y+1))) return true;
        const offset=fresh[0][x].timeUs-fresh[1][y].timeUs;
        for(let j=0;j<4;j++) {
            if (aligned.get(x+j)!==y+j ||
                Math.abs(fresh[0][x+j].timeUs-fresh[1][y+j].timeUs-offset)>2) return true;
        }
        return false;
    });
}

// Browser presentation can skip callbacks. Treat both complete file decodes as
// one alternative. Never fill a hole by joining samples from different clocks.
function playbackIndices(oldRows,fresh) {
    // Round only when there is a unique neighbour. Prefer an exact PTS and
    // never let two playback samples claim the same decoded picture.
    const seen=new Map();
    for (const [i,{timeUs:t}] of fresh.entries()) {
        if (!Number.isSafeInteger(t) || (i && t<=fresh[i-1].timeUs)) return null;
        seen.set(t,i);
    }
    const indices=[];
    for (const {timeUs:t} of oldRows) {
        if (!Number.isSafeInteger(t)) return null;
        let index=seen.get(t);
        if (index===undefined) {
            if (seen.has(t-1) && seen.has(t+1)) return null;
            index=seen.get(t-1) ?? seen.get(t+1);
        }
        if (index===undefined || (indices.length && index<=indices[indices.length-1])) return null;
        indices.push(index);
    }
    return indices;
}

async function retryMissedMP4(original,starts,signal) {
    const {metadata,sequences,pairs}=original;
    if (desktop || Number.isFinite($('span-seconds').valueAsNumber) || !metadata?.some(m=>m?.callbackMisses>0) ||
        !sides.every((s,i)=>{
            const m=metadata[i],file=localFiles[s];
            return !fromURL[s] && !recordings[s] && file instanceof File && file.size<=EQUALITY_BYTES &&
                starts[s]===0 && m?.mime==='video/mp4' && !m.remote && !m.decoded && !m.avc &&
                !m.avcFallback && !m.fileFallback && !m.overview && m.duration<300 &&
                sequences[i].length<4096 && sequences[i].reduce((n,x)=>n+x.image.width*x.image.height,0)<=DECK_PIXELS/2;
        })) return;
    const retry=[],indices=[];
    try {
        for (const [i,s] of sides.entries()) {
            check(signal);
            status('Rechecking both files after skipped browser frames…');
            const clip=await tsPreview(localFiles[s],{
                signal,movie:true,mime:metadata[i].mime,pixelBudget:DECK_PIXELS/2,expected:retry[0]?.aspect,
                progress:n=>display('placeholder','Rechecking '+s.toUpperCase()+' · '+n+' pictures')
            });
            // This worker identifies HLG from the decoded stream on both decks.
            // Keep signal-code comparisons separate from SDR previews.
            if (clip.partial || clip.truncated || typeof clip.metadata.hlg!=='boolean' ||
                (i && clip.metadata.hlg!==retry[0].metadata.hlg) ||
                clip.metadata.width!==metadata[i].width || clip.metadata.height!==metadata[i].height) return;
            const mapping=playbackIndices(sequences[i],clip.samples);
            if (!mapping) return;
            indices.push(mapping);
            retry.push(clip);
        }
        const fresh=retry.map(c=>c.samples);
        if (!fresh.some((seq,i)=>seq.length>sequences[i].length)) return;
        const image=fresh[0][0].image;
        if (fresh[1][0].image.width!==image.width || fresh[1][0].image.height!==image.height) return;
        const coverage=fresh.map(seq=>new Uint8Array(seq.length));
        const next=await compareWindows(fresh,starts,signal,true,coverage);
        check(signal);
        const aligned=new Map(next.map(p=>[p.reference,p.candidate]));
        if (next.length<=pairs.length ||
            !pairs.every(p=>aligned.get(indices[0][p.reference])===indices[1][p.candidate])) {
            if (!metadata.every(m=>m.callbackMisses>0)) return;
            const kept=disputedPlaybackPairs(indices,pairs,fresh,aligned);
            if (kept.length===pairs.length) return;
            return {...original,pairs:kept,metadata:metadata.map(m=>({...m,
                disputedPairs:pairs.length-kept.length}))};
        }
        return {sequences:fresh,metadata:retry.map((clip,i)=>({...clip.metadata,
                playbackMisses:metadata[i].callbackMisses||0,previousSamples:sequences[i].length})),
            pairs:next,windowCoverage:coverage,skipped:[false,false]};
    } catch {
        // A failed optional retry must not discard a usable comparison.
        // Cancellation still propagates through the original job.
        check(signal);
    }
}

// This tracks inputs to completed matcher calls, not decoder losses or
// proof of an edit. Older saved reports only recorded the accepted pairs.
function coverageNote({reason,windowCoverage,pairs,copyHints}) {
    if (reason) return 'No pairing attempted.';
    if (!windowCoverage) return '';
    const checked=windowCoverage.map(mask=>mask.reduce((n,v)=>n+v,0));
    const unresolved=checked.map(n=>n-pairs.length);
    const outside=windowCoverage.map((mask,i)=>mask.length-checked[i]);
    const counts=([a,b])=>'A '+a+' · B '+b+'.';
    return [
        unresolved.some(Boolean) ? 'Unresolved in matching windows · '+counts(unresolved) : '',
        copyHints?.size ? copyHints.size+' likely pairs in this encode. Adjacent pictures look nearly identical. Timing and picture order agree. These remain unscored.' : '',
        outside.some(Boolean) ? 'Untested outside matching windows · '+counts(outside) : ''
    ].filter(Boolean).join(' ');
}

function mse(a, b) {
    const x = a.data, y = b.data;
    let total = 0;
    for (let i = 0; i < x.length; i += 4)
        total += (x[i] - y[i]) ** 2 + (x[i+1] - y[i+1]) ** 2 + (x[i+2] - y[i+2]) ** 2;
    return total / (3 * a.width * a.height);
}
function summarize(sequences, pairs) {
    const [a, b] = sequences;
    const gaps = [];
    const used = [new Set(), new Set()];
    let total = 0;
    for (const p of pairs) {
        used[0].add(p.reference);
        used[1].add(p.candidate);
        p.mse = mse(a[p.reference].image, b[p.candidate].image);
        total += p.mse;
    }
    // Account for leading and trailing material as well as holes between pairs.
    for (let i = 0; i <= pairs.length; i++) {
        const start = [(pairs[i-1]?.reference ?? -1)+1, (pairs[i-1]?.candidate ?? -1)+1];
        const end = [pairs[i]?.reference ?? a.length, pairs[i]?.candidate ?? b.length];
        const ranges = [];
        for (let j = 0; j < 2; j++) {
            if (start[j] < end[j]) {
                const last = end[j] > start[j]+1 ? '–' + end[j] : '';
                ranges.push(sides[j].toUpperCase() + ' ' + (start[j]+1) + last);
            }
        }
        if (ranges.length) {
            const side=start[0]<end[0]?0:1;
            gaps.push({start:start[0],pos:Math.min(i, pairs.length-1), label:ranges.join(' and '),
                side,timeUs:sequences[side][start[side]].timeUs});
        }
    }
    return {sequences, pairs, gaps, used, mean:pairs.length ? total / pairs.length : null};
}
const psnr = score => score === null ? '—' : score === 0 ? '∞ dB' : (10*Math.log10(255*255 / score)).toFixed(2) + ' dB';
const time = sample => (sample.timeUs / 1e6).toFixed(3) + ' s';
const offset = (a,b) => (b.timeUs > a.timeUs ? '+' : '') + ((b.timeUs - a.timeUs)/1000).toFixed(1) + ' ms';
// Only display measurements for the pictures being reviewed. Neither live
// monitor labels nor exported labels touch the captured ImageData.
function reviewInfo(data, step, model, includeScores=true) {
    const pair=step.pair==null?null:data.pairs[step.pair];
    const frames=step.indices.map((n,i)=>n==null?null:data.sequences[i][n]);
    const [a,b]=frames;
    const likely=!pair && a && b && data.copyHints?.get(step.indices[0])?.candidate===step.indices[1];
    const state=pair?'Pair '+(step.pair+1):!data.pairs.length?'Solo':likely?'Likely pair':'Unpaired';
    const scores=pair && includeScores?vmaf.frameScores(a.timeUs,b.timeUs):null;
    const clocks=frames.map((frame,i)=>{
        const side='AB'[i];
        if (!frame) return side+' —';
        const source=frame.origin?.sourceIndex;
        const index=Number.isInteger(source)?'frame '+(source+1)+(frame.origin.field?' '+frame.origin.field:''):
            'p'+(step.indices[i]+1);
        return side+' '+index+'  '+counter(frame);
    });
    const lines=[clocks.join('    ')];
    if (!pair) lines.push(state+(a && b && !likely?' · By order':'')+' · Unscored');
    else {
        lines.push(state+' · Δ '+offset(a,b)+(includeScores?' · RGB '+psnr(pair.mse):''));
        if (scores) {
            const m=scores.metrics, primary=model==='v1'?'v1':'NEG';
            const value=key=>m[key]??'—';
            lines.push('VMAF '+primary+' '+value(model)+' · SSIM '+value('float_ssim')+(scores.hlg?' · HLG signal':''));
            lines.push('PSNR Y/Cb/Cr dB '+['psnr_y','psnr_cb','psnr_cr'].map(value).join('/'));
            lines.push('Scored frames A '+(scores.reference+1)+' / B '+(scores.candidate+1));
            lines.push('NEG '+value('neg')+' · v1 '+value('v1')+' · Legacy '+value('legacy'));
            if (m.cambi!=null) lines.push('CAMBI A '+value('cambi_source')+' · B '+value('cambi')+' · Added '+value('cambi_full_reference'));
        } else if (includeScores) lines.push('No linked file score');
    }
    return {lines,frames,paired:!!pair};
}
function currentStep() {
    if (gapStep) return gapStep;
    if (!result.pairs.length) return result.positions && {indices:result.positions.map((n,i)=>i===result.side?n:null)};
    const pair=result.pairs[picturePosition];
    return pair && {indices:[pair.reference,pair.candidate],pair:picturePosition};
}
function refreshStats() {
    const available=!!result && !movie;
    show('show-stats',available);
    const step=available && $('show-stats').getAttribute('aria-pressed')==='true' && currentStep();
    show('frame-stats',!!step);
    if (!step) return;
    const {lines}=reviewInfo(result,step,qualityModel.value);
    const panel=$('frame-stats');
    panel.classList.toggle('unverified',step.pair==null);
    for (const [i,el] of Array.from(panel.children).entries()) {
        el.hidden=!lines[i];
        el.textContent=lines[i]||'';
    }
    panel.setAttribute('aria-label',lines.join('. '));
}
$('show-stats').onclick=()=>{
    const button=$('show-stats');
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
    refreshStats();
};
function wipe() {
    if (movie) return movie.render(player.view(), Number($('split').value));
    if (!result?.pairs.length) return;
    const ratio = Number($('split').value);
    $('divider').style.left = ratio + '%';
    const {sequences:[a,b], pairs} = result;
    const pair = pairs[Number($('timeline').value) - 1];
    const [i,j]=gapStep?.indices ?? [pair.reference,pair.candidate];
    const left=a[i]?.image,right=b[j]?.image;
    const view=paintPreview(panel,left,right,player.view(),ratio,!gapStep);
    show('wipe',view==='wipe');
}
// Coverage changes only when a comparison finishes. Cache a separate
// background per deck, then paint just the current cursor on each visit.
const stripLayers = new WeakMap();
function drawStrip(i, selected) {
    const el = $('strip-' + sides[i]), ctx = el.getContext('2d');
    const n = result.sequences[i].length;
    ctx.clearRect(0,0,el.width,el.height);
    if (!n) return;
    const step = el.width / n;
    const used = result.used[i];
    let layer = stripLayers.get(used);
    if (!layer) {
        layer = document.createElement('canvas');
        layer.width = el.width;
        layer.height = el.height;
        const base = layer.getContext('2d');
        for (let k = 0; k < n; k++) {
            base.fillStyle = used.has(k) ? '#87e6cc' : '#ffb787';
            base.fillRect(k*step, 4, Math.max(1, step-1), el.height-8);
        }
        stripLayers.set(used, layer);
    }
    ctx.drawImage(layer, 0, 0);
    if (selected !== undefined) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(selected*step, 0, Math.max(step-1, 4), el.height);
    }
}
let picturePosition=0;
$('bay-picture').addEventListener('benchactive',()=>{
    if(result) signals.update(picturePosition);
});
// Report the retained source lines separately from the playback clock. A
// field-rate pair can have two different positions with the same source PTS.
function scanSummary(m) {
    const scan=m?.scan;
    if (!scan) return '';
    if (!scan.active && m.picture) return 'No deinterlacing · original timing';
    if (!scan.active) return scan.mode==='off' ? 'Off · original timing' : 'Progressive · unchanged';
    return scan.mode.slice(0,3).toUpperCase()+' · one per '+scan.mode.slice(4) + (scan.override ? ' · order overridden' : '');
}
function updateFieldTrace() {
    if (!desktop || !result || $('bay-cadence').hidden) return;
    const pair=gapStep?null:result.pairs[picturePosition];
    if (!pair && !result.positions && !gapStep) return;
    for (const [i,side] of sides.entries()) {
        const m=result.metadata?.[i], key='scan-readout-'+side;
        show(key,!!m?.scan);
        if (!m?.scan) continue;
        const index=gapStep ? gapStep.indices[i] : pair ? (i ? pair.candidate : pair.reference) : result.positions[i];
        const origin=result.sequences[i][index]?.origin;
        const trace=origin ? '\n#'+(origin.sourceIndex+1)+(origin.field ? ' · '+origin.field : '')+' · PTS '+origin.sourcePts+' × '+m.scan.timeBase : '';
        display(key,scanSummary(m)+(m.picture ? '\n'+m.picture.summary : '')+trace);
    }
}
$('bay-cadence').addEventListener('benchactive',updateFieldTrace);
function updateInstruments(pos) {
    picturePosition=pos;
    refreshStats();
    meter.update(pos);
    updateFieldTrace();
    if (!$('bay-picture').hidden) signals.update(pos);
    desk.update(pos);
}
function fitStage() {
    // The monitor can change shape during playback. Keep the wipe exactly
    // on the visible pixels without clearing or resizing the drawing buffer.
    const screen=$('screen'), image=$('image');
    if (!screen.clientWidth || !screen.clientHeight || !image.height || !image.width) return;
    const fraction = (image.width/image.height) / (screen.clientWidth/screen.clientHeight);
    $('stage').style.width = Math.min(1, fraction) * 100 + '%';
    $('stage').style.height = Math.min(1, 1/fraction) * 100 + '%';
    $('stage').classList.toggle('narrow', fraction < .9 || Math.min(1,fraction)*screen.clientWidth < 260);
}
new ResizeObserver(fitStage).observe($('screen'));
function sizeStage({width,height}) {
    $('image').width = width;
    $('image').height = height;
    fitStage();
}
function selectDeck(side) {
    if (!result || result.pairs.length || !result.sequences[side].length) return;
    result.side = side;
    const sequence = result.sequences[side], name = sides[side].toUpperCase();
    const {image} = sequence[0];
    sizeStage(image);
    stepLabels('frame');
    $('timeline').max = sequence.length;
    $('timeline').setAttribute('aria-label','Deck '+name+' sample');
    $('image').setAttribute('aria-label','Deck '+name+' independent preview');
    display('grid', 'Deck '+name+' · '+image.width+' × '+image.height);
    signals.show(result, i => { player.stop(); visit(i); });
    visit(result.positions[side]);
}
function visitSolo(index) {
    const {side,sequences,positions} = result;
    const seq = sequences[side];
    const pos = Math.max(0, Math.min(index,seq.length-1));
    const sample = seq[pos], name = sides[side].toUpperCase();
    positions[side] = pos;
    $('timeline').value = pos+1;
    $('timeline').disabled = seq.length < 2;
    $('prev').disabled = pos===0;
    $('next').disabled = pos===seq.length-1;
    show('wipe',false);
    show('empty',false);
    for (const [i,key] of sides.entries()) {
        const current = sequences[i][positions[i]];
        readout($('clock-'+key), key.toUpperCase()+' ',
            [current ? time(current) : '—',current ? time(sequences[i].at(-1)).length : 1]);
        drawStrip(i, i===side ? pos : undefined);
    }
    const n=[pos+1,String(seq.length).length];
    readout($('position'),name+' · ',n,' / '+seq.length);
    readout($('details'),'Deck '+name+' · Sample ',n,' · ',[time(sample),time(seq.at(-1)).length],
        ' · No comparative score.');
    panel.putImageData(sample.image,0,0);
    player.drawSolo(side,sample,pos);
    vmaf.track(side?null:sample.timeUs,side?sample.timeUs:null,false);
    viewer.track(side?null:sample.timeUs,side?sample.timeUs:null,false);
    tapeText.track(side?null:sample.timeUs,side?sample.timeUs:null);
    updateInstruments(pos);
}
function setReview(on) {
    review=on?reviewSteps(result):null;
    $('show-gaps').checked=on;
    const ranges=result.gaps.length;
    if (ranges) {
        const [a,b]=result.sequences.map(seq=>seq.length-result.pairs.length);
        const mode=on?'shown':'hidden';
        display('gap-mode','Gaps · '+ranges+' '+mode);
        const summary=ranges+' unpaired '+(ranges===1?'range':'ranges')+' '+mode+
            ' in playback · A '+a+' · B '+b;
        display('gap-label',summary);
        $('gap-option').title=summary+'. Toggle playback only. Scores and exports stay the same.';
    }
    show('timeline',!on);
    show('review-timeline',on);
    $('review-timeline').max=review?.steps.length??1;
    stepLabels(on?'frame':'pair');
    player.labelControls();
}
$('show-gaps').onchange=()=>{
    player.stop();
    const cursor=gapCursor(), prior=hiddenGap;
    const next=cursor==null ? picturePosition : review.matched.findIndex(i=>i>cursor);
    setReview($('show-gaps').checked);
    // A quick hide/show returns to the exact sample, even at either end.
    // Moving the paired cursor or changing results clears this bookmark.
    hiddenGap=null;
    if (review && resumeGap(prior)) return;
    visit(next<0?result.pairs.length-1:next);
    if (!review) hiddenGap=cursor;
};
function reviewVisit(index,focus,recalling=false) {
    if(!review)return visit(index);
    const pos=Math.max(0,Math.min(index,review.steps.length-1));
    const step=review.steps[pos];
    if(step.pair!=null)return visit(step.pair);
    if(gapStep!==step)clearGapEvidence();
    gapStep=step;
    // Zero has no corresponding pair. A vote here is a clip-only rating.
    $('timeline').min=0;
    $('timeline').value=0;
    $('review-timeline').value=pos+1;
    $('prev').disabled=pos===0;
    $('next').disabled=pos===review.steps.length-1;
    const frames=step.indices.map((n,i)=>n==null?null:result.sequences[i][n]);
    const who=frames[0]?(frames[1]?'A + B':'A'):'B';
    const likely=result.copyHints?.get(step.indices[0])?.candidate===step.indices[1] && frames.every(Boolean);
    display('gap-badge',likely?'Likely pair · Unscored':'Unpaired · '+who+(frames.every(Boolean)?' · By order':' only'));
    show('gap-badge',true);
    display('position',likely?'Likely pair':'Unpaired '+who);
    const outside=step.indices.flatMap((n,i)=>n!=null && result.windowCoverage?.[i][n]===0 ? [sides[i].toUpperCase()] : []);
    const why=outside.length ? 'Outside matching windows on '+outside.join(' and ')+'. ' : '';
    display('details',likely?'A '+(step.indices[0]+1)+' and B '+(step.indices[1]+1)+
        ' · Timing and picture order agree. Nearly identical neighbors prevent a unique match. No score.':
        'Unpaired '+who+' · '+why+(frames.every(Boolean)?'Shown by order within the gap. No verified timing or score.':'No verified partner or score.'));
    for(const [i,key] of sides.entries()){
        const n=step.indices[i];
        drawStrip(i,n??undefined);
        display('clock-'+key,key.toUpperCase()+' '+(n==null?'—':(n+1)+' · '+time(frames[i])));
    }
    const side=focus??(frames[0]?0:1);
    updateFieldTrace();
    desk.gap(side,step.indices[side],recalling,step.indices);
    vmaf.track(frames[0]?.timeUs??null,frames[1]?.timeUs??null,false);
    viewer.track(frames[0]?.timeUs??null,frames[1]?.timeUs??null,false);
    tapeText.track(frames[0]?.timeUs??null,frames[1]?.timeUs??null);
    player.draw(...frames,null,pos,true);
    refreshStats();
    wipe();
}
function visit(index) {
    hiddenGap=null;
    if (!result) return;
    if (!result.pairs.length) return visitSolo(index);
    const {pairs, sequences:[a,b]} = result;
    const pos = Math.max(0, Math.min(index, pairs.length - 1));
    const p = pairs[pos];
    if(gapStep){clearGapEvidence();gapStep=null;show('gap-badge',false);$('timeline').min=1}
    const cursor=review?.matched[pos]??pos;
    if(review)$('review-timeline').value=cursor+1;
    $('prev').disabled = cursor === 0;
    $('next').disabled = cursor + 1 === (review?.steps.length??pairs.length);
    $('timeline').disabled = pairs.length < 2;
    drawStrip(0, p?.reference);
    drawStrip(1, p?.candidate);
    show('empty', !p);
    const left = a[p.reference], right = b[p.candidate];
    $('timeline').value = pos + 1;
    const n=[pos+1,String(pairs.length).length];
    readout($('position'),'Pair ',n,' / '+pairs.length);
    readout($('clock-a'),'A ',[p.reference+1,String(a.length).length],' · ',[time(left),time(a.at(-1)).length]);
    readout($('clock-b'),'B ',[p.candidate+1,String(b.length).length],' · ',[time(right),time(b.at(-1)).length]);
    if (result.encodeOrder) {
        readout($('details'),'Encoder order · Pair ',n,' · B − A = ',[offset(left,right),10],
            ' · Preview PSNR ',[psnr(p.mse),9]);
        // The scope's readout is display-only. The actual pair has no hash.
        player.draw(left,right,{...p,distance:'—'},cursor);
    } else {
        readout($('details'),'Pair ',n,' · B − A = ',[offset(left,right),10],
            ' · Hash distance ',[p.distance,2],' / 64 · Preview PSNR ',[psnr(p.mse),9]);
        player.draw(left,right,p,cursor);
    }
    vmaf.track(left.timeUs,right.timeUs);
    viewer.track(left.timeUs,right.timeUs);
    tapeText.track(left.timeUs,right.timeUs);
    updateInstruments(pos);
    wipe();
}
// Report observations for each deck. Totals are presentation counters, not
// a source index. Compare the capture count before any pairing or resampling.
function captureNotes(metadata, skipped, identical) {
    const affected = ['A','B'].filter((_,i) => skipped[i]).join(' and ');
    const warning = affected ? 'Possible skipped or uncaptured pictures on ' + affected +
        '. This warning covers the preview. Check the originals before concluding a frame was lost.' : '';
    const counts = metadata?.map((m,i) => {
        if (!m || (i && identical)) return '';
        const deck = (identical ? 'A and B' : ['A','B'][i]) + ' · ';
        if (m.clockCorrections) return deck + 'Playback clock corrected. All ' + m.retained +
            ' browser frames retained. See Streams for callback counts.';
        const details = [];
        if (m.countMismatch) details.push('browser counted ' + m.presented + ' frames');
        if (m.uncertainTail) details.push('the last picture may be held or the final callback may be missing');
        if (m.callbackMisses) details.push(m.callbackMisses +
            (m.callbackMisses === 1 ? ' presentation' : ' presentations') + ' missing from callbacks');
        if (m.dropped) details.push(m.dropped + (m.dropped === 1 ? ' browser drop' : ' browser drops'));
        return details.length ? deck + m.retained + ' samples retained, ' + details.join(', ') + '.' : '';
    }).filter(Boolean).join(' ');
    return {warning,counts};
}

// Only Cadence requests this view. Rebuild the small inputs from the retained
// previews, including after a saved comparison reopens. Never change result.pairs,
// navigation, exports or quality scoring. Keep both clocks in a single window.
function reviewRate(result) {
    const {sequences,metadata}=result;
    if (!result.pairs.length || result.identical || result.reason || result.tones ||
        !metadata || sequences.some(seq=>seq.length<4)) return null;
    const spans=sequences.map(seq=>seq.at(-1).timeUs-seq[0].timeUs);
    const periods=spans.map((span,i)=>Math.round(span/(sequences[i].length-1)));
    const fast=Math.min(...periods), slow=Math.max(...periods);
    if (fast<1000 || slow*100<fast*104) return null;
    if (slow*100>fast*401) return {reason:'The faster clock exceeds the 4× review limit.'};
    if (sequences.some((seq,i)=>seq.length>MAX_FRAMES || spans[i]>60_000_000)) {
        return {reason:'Select a shorter excerpt and compare again. Review up to '+MAX_FRAMES+' samples and 60 seconds per deck.'};
    }
    for (const [i,seq] of sequences.entries()) {
        const m=metadata[i], deck=i?'B':'A';
        if (!m || result.seek || m.seek || m.overview || m.scan?.active ||
            result.partial?.[i] || result.skipped?.[i] || m.callbackMisses || m.dropped ||
            m.countMismatch || m.uncertainTail || m.clockCorrections || m.clockRestart ||
            // File decoders also count pictures read before the chosen start.
            m.disputedPairs || (m.retained!=null && m.retained!==seq.length) ||
            (!result.truncated?.[i] && m.decoded!=null && m.decoded!==seq.length) ||
            seq.some(s=>s.interrupted)) {
            return {reason:'Repeat review needs an uninterrupted sample for every picture on '+deck+'.'};
        }
        // Match the Rust clock check, allowing a millisecond of container rounding.
        const last=seq.length-1;
        if (seq.some(({timeUs:t},j)=>!Number.isSafeInteger(t) || (j && t<=seq[j-1].timeUs) ||
            Math.abs((t-seq[0].timeUs)*last-spans[i]*j)>1000*last)) {
            return {reason:'Repeat review needs a steady frame rate on '+deck+'.'};
        }
    }
    return {run:async signal=>{
        check(signal);
        const [a,b]=sequences.map(seq=>packed(seq,seq[0].timeUs));
        const links=await align(a,b,{signal,rateMap:true});
        return {links};
    }};
}

// Compare the file clocks separately from the alignment. A presentation
// callback count describes the preview and cannot prove an input rate change.
function frameRateSummary(result, videos=[]) {
    const {sequences, pairs}=result;
    if (sequences.length!==2 || sequences.some(seq=>!seq.length)) return '';
    const fmt=n=>String(Number(n.toFixed(3)));
    const clocks=sequences.map((seq,i)=>{
        const m=result.metadata?.[result.identical?0:i]||{};
        const video=videos[i], header=video?.fps;
        const declared=Number.isFinite(header) && header>0 && header<=1000;
        const sampled=result.seek || m.seek || m.overview || m.scan?.active;
        const limited=sampled || result.partial?.[i] || result.skipped?.[i] || m.callbackMisses ||
            m.dropped || m.countMismatch || m.uncertainTail || m.clockCorrections || m.clockRestart ||
            seq.some(s=>s.interrupted);
        const span=seq.at(-1).timeUs-seq[0].timeUs;
        const step=span/(seq.length-1);
        const ordered=Number.isFinite(step) && step>=1000 && seq.every((s,j)=>!j || s.timeUs>seq[j-1].timeUs);
        const measured=ordered && !limited && m.decoded===seq.length;
        const hz=ordered?1e6/step:0;
        const stable=ordered && !limited && seq.length>=6 && seq.every((s,j)=>!j ||
            Math.abs(s.timeUs-seq[j-1].timeUs-step)<=Math.max(1100,.04*step));
        const label=i?'B ':'A ';
        if (declared) {
            const source=video.timing==='track average'?'track average':'declared';
            return {rate:header, stable:stable && Math.abs(hz/header-1)<.005, step,
                text:label+fmt(header)+' fps ('+source+')'};
        }
        if (measured) return {rate:hz, stable, step, text:label+fmt(hz)+' fps (measured average)'};
        return {text:label+(ordered && !sampled ? fmt(hz)+' samples/s (preview estimate)' : 'fps unknown')};
    });
    const [a,b]=clocks;
    let text='Frame rate · '+a.text+' → '+b.text;
    if (a.rate && b.rate) {
        const delta=Number(fmt(b.rate-a.rate));
        text+=delta?' · B '+(delta>0?'+':'')+delta+' fps.':' · Same rate.';
    } else text+=' · Input rate difference unknown.';
    if (result.encodeOrder) return text+' '+encodeOrderNote(result);
    if (!pairs.length) return text+' No shared pairs to assess cadence.';
    const left=sequences.map(seq=>seq.length-pairs.length);
    if (!left.some(Boolean)) return text;
    // Between close time anchors, count only the excess on the faster side.
    // A repeated 1:2 gap can explain one extra sample, never all three.
    // Keep shared misses, unmatched ends and isolated mixed gaps unresolved.
    if (a.stable && b.stable && pairs.length>=6 && Math.abs(b.rate/a.rate-1)>=.01) {
        const fast=b.rate>a.rate?1:0, slow=1-fast;
        const keys=['reference','candidate'];
        const f=keys[fast], s=keys[slow];
        const ratio=clocks[fast].rate/clocks[slow].rate;
        const first=pairs[0], last=pairs.at(-1);
        const elapsed=(k,p)=>sequences[k][p[keys[k]]].timeUs-sequences[k][first[keys[k]]].timeUs;
        const aligned=p=>Math.abs(elapsed(0,p)-elapsed(1,p))<=clocks[fast].step+1100;
        if (Math.min(elapsed(0,last),elapsed(1,last))>=250000 && aligned(last) &&
            pairs.length>=.75*(last[s]-first[s]+1)) {
            let fits=0, runs=0;
            const mixed=new Map();
            for (let j=1;j<pairs.length;j++) {
                const p=pairs[j-1], q=pairs[j], n=q[f]-p[f];
                const steps=q[s]-p[s], excess=n-steps;
                if (steps<1 || steps>2 || excess<1 || Math.abs(n-steps*ratio)>=1 ||
                    !aligned(p) || !aligned(q)) continue;
                if (steps===1) {
                    fits+=excess;
                    runs++;
                } else mixed.set(excess,(mixed.get(excess)||0)+1);
            }
            for (const [excess,count] of mixed) if (count>=2) {
                fits+=excess*count;
                runs+=count;
            }
            if (runs>=2) {
                left[fast]-=fits;
                text+=' Likely cadence change · '+fits+' unpaired '+(fast?'B':'A')+' pictures fit the rate difference.';
            }
        }
    }
    return text+' Unexplained unpaired pictures · A '+left[0]+' / B '+left[1]+'.';
}

function present(demo, skipped = [false, false], truncated = [false, false], seek = false, identical = false, partial = [false, false]) {
    const {sequences, pairs, gaps, mean} = result;
    show('share-report',!!pairs.length);
    result.skipped = skipped;
    result.truncated = truncated;
    result.seek = seek;
    result.identical = identical;
    result.partial = partial;
    desk.show(result);
    tapeShelf.updateSpines();
    refreshGuide(true);
    const native = result.metadata?.filter(Boolean).every(m=>m.decoded);
    display('activity-summary', ['Perceptual activity · '+(seek ? 'seek samples' : native ? 'decoded samples' : 'browser samples'),
        ...signals.summary(result)].join('\n'));
    const ended = ['A','B'].filter((_,i) => partial[i]).join(' and ');
    const stopped=result.metadata?.find(m=>m?.tsStopped);
    const cutoff=stopped ? 'Partial TS preview · '+ended+' stopped after '+stopped.retained+
        ' pictures. The decoder could not finish. Inspect the original in MPEG-TS.' : '';
    const sampling = [
        encodeOrderNote(result),
        ...sides.map(k=>playbackProxy(k)?k.toUpperCase()+' · AV1 playback copy. Preview bytes and picture readings describe the H.264 copy. VMAF uses the original.':''),
        result.metadata?.[0]?.fileDecode ? 'Local file decode · Last picture duration estimated.' : '',
        result.metadata?.[0]?.disputedPairs ? 'Playback missed pictures. Pairs left unscored after the file check disagreed · '+result.metadata[0].disputedPairs+'.' : '',
        result.metadata?.[0]?.previousSamples ? 'Rechecked both files after missed browser updates. Kept all earlier pairs. Additional pictures on A and B · '+
            result.metadata.map(m=>m.retained-m.previousSamples).join(' / ')+'.' : '',
        coverageNote(result),
        result.metadata?.[0]?.hlg ? 'HLG signal preview · No HDR display transform.' : '',
        result.metadata?.some(m=>m?.fileDecode && m.assumed709) ? 'Missing color tags. Preview assumes limited BT.709.' : '',
        result.metadata?.[0]?.fileFallback ? result.metadata[0].fileFallback+' Both decks used browser playback.' : '',
        ...sides.map((side,i)=>result.metadata?.[i]?.ts || result.metadata?.[i]?.queue ?
            side.toUpperCase()+(result.metadata[i].ts?' · TS':' · TapeDeck')+' preview · Last picture duration estimated.'+
            (result.metadata[i].sd43?' 8:9 pixels · 4:3 display · SMPTE 170M. Preview only.':'')+
            (result.metadata[i].assumed709?' Missing color tags. Preview assumes limited BT.709.':'') : ''),
        ...sides.map((side,i) => result.metadata?.[i]?.scan ? side.toUpperCase()+' · '+scanSummary(result.metadata[i])+'. See Cadence for field timing.' : ''),
        result.metadata?.[0]?.reused ? 'Reused local A preview.' : '',
        ...sides.map((side,i)=>result.metadata?.[i]?.avc ? side.toUpperCase()+' · AVC decoder preview.' :
            result.metadata?.[i]?.avcFallback ? side.toUpperCase()+' · AVC preview unavailable. Used playback.' : ''),
        result.metadata?.some(m => m?.clockRestart) ? 'Rechecked from the start after a playback clock jump.' : '',
        result.metadata?.some(m => m?.overview) ? 'Overview · Time sampling skips pictures by design. Choose a shorter analysis length to inspect a gap.' : '',
        identical ? 'Identical files · Verified byte for byte. Both decks share one preview. Coverage counts captured samples only.' : '',
        cutoff || (ended ? 'Partial preview · Capture stopped early on ' + ended + '.' : ''),
        seek ? 'Seek preview · Up to 10 samples/s. Timing is approximate. Check the original files for missing frames.' : '',
    ].filter(Boolean).join(' ');
    const trimmed = ['A','B'].filter((_,i) => truncated[i]).join(' and ');
    const ranges = sequences.map((seq,i) => seq.length ?
        sides[i].toUpperCase()+' '+time(seq[0])+' – '+time(seq.at(-1)) : '').filter(Boolean).join(' · ');
    const preview = trimmed ? 'Selected excerpts · '+ranges+'. Originals unchanged.' :
        demo ? '' : (ended ? 'Captured range · ' : 'Full clip · ')+ranges+'.';
    const {warning,counts} = captureNotes(result.metadata, skipped, identical);
    const independent=!pairs.length && !!result.reason;
    $('results').classList.toggle('independent',independent);
    display('preview-heading',pairs.length?'Preview coverage':independent?'Independent previews':'Preview coverage · no pairs');
    display('pair-heading',result.encodeOrder?'Encoder order':independent?'Preview size':'Matched pairs');
    display('coverage-heading-a',independent?'Deck A':'Reference coverage');
    display('coverage-heading-b',independent?'Deck B':'Encode coverage');
    $('sampling-note').classList.toggle('attention',!!(warning || ended || seek || result.metadata?.[0]?.disputedPairs));
    display('sampling-note', [sampling, preview, warning, counts].filter(Boolean).join(' '));
    show('sampling-note', !!(sampling || preview || warning || counts));
    const rateText=demo?'':frameRateSummary(result,sides.map(side=>deckFormat.video(side)));
    display('rate-change',rateText);
    show('rate-change',!!rateText);
    const first = sequences.find(seq => seq.length)[0];
    const {width,height} = first.image;
    sizeStage(first.image);
    if (!pairs.length) {
        const {reason} = result;
        const encodeOrder=activeSchedule();
        const heading = reason || (encodeOrder?'No preview pairs. VMAF can use the encoder’s frame order':'No shared pictures verified');
        const both = sequences.every(seq => seq.length);
        result.positions = [0,0];
        display('identity', 'Independent' + (seek ? ' · 10 Hz' : ''));
        display('count',reason ? '—' : '0');
        display('quality','—');
        show('gap-info',false);
        show('jump',false);
        show('download',false);
        $('download').disabled = true;
        show('save-signals',true);
        for (const [i,side] of sides.entries()) {
            const n = sequences[i].length;
            display('coverage-'+side,reason || !n ? '—' : '0.0%');
            display('unpaired-'+side,n ? n+' samples' : files[side]?'Not inspected':'Empty');
        }
        show('results',true);
        show('sampling-note',true);
        display('sampling-note',[heading, ranges, sampling, warning, counts].filter(Boolean).join(' · '));
        selectDeck(sequences[0].length ? 0 : 1);
        if (cutoff) return status(cutoff,true);
        status(heading + '. ' + (both ? 'Use A or B to play and inspect each deck.' : 'Play or scrub deck '+(sequences[0].length?'A':'B')+'.') +
            (reason || encodeOrder ? '' : result.metadata?.[0]?.fileFallback ?
                ' Browser playback was used. Check color tags on both originals and confirm the start times.' :
                ' If the footage overlaps later, change the starts and compare again.') +
            (seek ? ' Seek timing is approximate.' : '') + (warning ? ' '+warning : ''), !!warning);
        return;
    }
    $('timeline').max = Math.max(1,pairs.length);
    show('gap-option',gaps.length>0);
    show('gi-gap',gaps.length>0);
    show('trial-drawer',true);
    setReview(!result.encodeOrder && !demo && gaps.length>0);
    display('identity', result.encodeOrder ? 'Encoder order' : demo ? 'Test card' : reelKind() ? 'Demo reel' : seek ? 'Seek preview · 10 Hz' : ended ? 'Partial preview' : identical ? 'Identical files' : trimmed ? 'Trimmed preview' : 'Your clips');
    display('count', pairs.length);
    display('grid', width + ' × ' + height + ' previews');
    display('quality', psnr(mean));
    for (const [i, side] of sides.entries()) {
        const n = sequences[i].length;
        display('coverage-' + side, (pairs.length*100/n).toFixed(1) + '%');
        display('unpaired-' + side, (n-pairs.length) + ' of ' + n +
            (result.encodeOrder ? (i?' repeated outputs':' skipped inputs') : ' unpaired'));
    }
    show('gap-info', gaps.length > 0);
    show('jump', !!gaps.length && !!pairs.length);
    for (const gap of gaps) {
        const item = document.createElement('li');
        const start=gap.start;
        const button=document.createElement('button');
        button.type='button';
        button.textContent = gap.label+(result.copyHints?.has(start)?' · Likely pairs · Unscored':'');
        button.title='Open this unpaired picture in Graphs';
        button.onclick=()=>{if (!task && seekTime(gap.side,gap.timeUs)) viewer.openAt(gap.side);};
        item.append(button);
        $('gaps').append(item);
    }
    show('results', true);
    $('download').disabled = !pairs.length;
    const afterGap = demo ? pairs.findIndex(p => p.reference >= 10) : 0;
    signals.show(result, i => { player.stop(); visit(i); });
    visit(afterGap);
    if(review && review.steps[0].pair==null)reviewVisit(0);
    let note = demo ? 'Demo · Source timecode · 24 fps sampled at 8 Hz. B skips sample 10 (00:00:01:03). Check Gaps to inspect it.'
                    : result.metadata?.some(m=>m?.ts) ? 'TS decoder · Drag the divider or step through matched pairs.'
                    : result.metadata?.some(m=>m?.queue || m?.fileDecode) ? 'Local FFmpeg decoder · Drag the divider or step through matched pairs.'
                    : native ? 'Mac decoder · Drag the divider or step through matched pairs.'
                    : 'Your clips · Results use browser samples. Drag the divider or step through matched pairs.';
    if (result.encodeOrder) note='Step through unique source pictures. Turn on Gaps to see all repeats and skipped inputs.';
    if (review) note='Uncheck Gaps to play verified pairs only. Unpaired pictures have no verified match. They stay in the report and never count toward scores.';
    if (preview) note = preview + ' ' + note;
    if (sampling) note = sampling + ' ' + note;
    if (warning) note += ' ' + warning;
    if (reelKind()) note = 'Demo · '+reels[reelKind()].hint+' '+note;
    status(note, !!warning || !pairs.length);
}
function readStarts(demo=false, decks=sides) {
    const starts = {a:0,b:0};
    for (const side of decks) {
        if (demo || !files[side] || fromURL[side]) continue;
        const box = $('start-'+side);
        const start = Math.round(box.valueAsNumber * 1e6);
        if (!box.validity.valid || !Number.isSafeInteger(start) || start < 0) {
            status('Start '+side.toUpperCase()+' must be in seconds with up to three decimals.',true);
            box.focus();
            return;
        }
        starts[side] = start;
    }
    return starts;
}
// Source playback uses the browser's native decoders. It never creates sample
// arrays, pair indices or scores. The shorter source holds at its own end.
// Local media stays in the native decoder. The host may opt into a per-start
// limit. It does not affect network inputs or the analysis budget.
const playbackLimit = Number(document.body.dataset.playbackLimitSeconds);
const PLAY_SECONDS = Number.isSafeInteger(playbackLimit) && playbackLimit > 0 ? playbackLimit : Infinity;
function sourceSession(clips,signal) {
    const meters=levels.source(clips,signal);
    const master = clips.reduce((a,b) => a.length >= b.length ? a : b);
    const duration = master.length;
    const slider = $('timeline');
    let current = 0, timer = null, generation = 0, lastCorrection = 0, targetRate = 1;
    const stamp = seconds => counter({timeUs:seconds*1e6});
    function update(elapsed) {
        current = Math.max(0, Math.min(duration, elapsed));
        slider.value = Math.round(current*1000);
        slider.setAttribute('aria-valuetext', current.toFixed(3)+' seconds');
        display('position', stamp(current).split('.')[0]+' / '+stamp(duration).split('.')[0]);
        $('prev').disabled = current === 0;
        $('next').disabled = current >= duration;
        for (const c of clips) {
            meters.read(c);
            const seconds=c.start + Math.min(c.length,current);
            desk.sourceTime(sides.indexOf(c.side),Math.round(seconds*1e6));
            const clock = stamp(seconds);
            display('counter-'+c.side, clock);
            display('clock-'+c.side, c.side.toUpperCase()+' '+clock+(current >= c.length ? ' · End' : ''));
        }
    }
    function seek(elapsed) {
        update(elapsed);
        for (const c of clips) c.video.currentTime = c.start + Math.min(c.length, current);
    }
    function listen(sound, level) {
        let adjustable=true;
        for (const c of clips) {
            const muted=sound!=='both' && c.side!==sound;
            if(!muted && c.video.playbackRate!==targetRate) c.video.playbackRate=targetRate;
            // Some device players ignore a volume write or only expose system volume.
            try { if (c.video.volume!==level)c.video.volume=level; }
            catch { adjustable=false; }
            if(Math.abs(c.video.volume-level)>.001)adjustable=false;
            if (c.video.muted !== muted) c.video.muted = muted;
        }
        return adjustable;
    }
    function speed(rate) {
        targetRate = rate;
        for (const c of clips) if (c.video.playbackRate !== rate) c.video.playbackRate = rate;
    }
    function pause() {
        generation++;
        timer?.();
        timer = null;
        for (const c of clips) c.video.pause();
    }
    function play(rate, loop) {
        meters.listen();
        if (current >= duration) seek(0);
        const version = ++generation;
        speed(rate);
        let covered = false, mark = performance.now(), rejoinUntil = 0, correcting = null;
        function failed() {
            if (version !== generation) return;
            player.stop();
            status('Tap Play on the monitor to resume local playback.', true);
        }
        function tick(now) {
            if (version !== generation) return;
            // The ears hear decoder seeks, even if the picture looks smooth.
            // Track the selected sound until it ends. Only the muted deck
            // may be nudged to catch up. The longest clip still sets the end.
            const audible = clips.find(c => !c.video.muted && !c.video.paused &&
                !c.video.ended && current<c.length);
            const leader = audible ?? master;
            let elapsed = leader.video.ended ? duration : leader.video.currentTime - leader.start;
            // WebKit may freeze muted video elements while the window is
            // occluded. Follow a playing audio deck when possible. Otherwise
            // advance the transport, then cue the decoders once on return.
            // This display clock never enters the analysis or CSV.
            const hidden = desktop && document.hidden;
            if (hidden || covered) {
                if (!audible) elapsed = current+Math.max(0,now-mark)*targetRate/1000;
                if (!hidden && elapsed < duration) {
                    // Muted decoders can finish the same seek at different times.
                    // Recheck after the first paint, then restore ordinary pacing.
                    rejoinUntil = now + 600;
                    lastCorrection = now;
                    for (const c of clips) {
                        const pos = c.start+Math.min(c.length,elapsed);
                        if (Math.abs(c.video.currentTime-pos)>.045) c.video.currentTime=pos;
                        if (c.video.paused && elapsed<c.length) c.video.play().catch(failed);
                    }
                }
                covered = hidden;
            }
            mark = now;
            if (elapsed >= duration) {
                pause();
                // Cue directly to the in-points. Seeking the end first
                // flushes both decoders twice at every loop boundary.
                if (loop()) {
                    seek(0);
                    play(targetRate, loop);
                } else {
                    seek(duration);
                    player.stop();
                }
                return;
            }
            if (hidden) {
                update(elapsed);
                timer = playbackFrame(tick);
                return;
            }
            const rejoining = now < rejoinUntil;
            // Follow a real media clock, including buffering and rate changes.
            // Correct gross deck skew without repeatedly seeking a slow decoder.
            for (const c of clips) {
                if (c === leader || !c.video.muted || c.video.seeking || leader.video.seeking) continue;
                if (elapsed >= c.length) {
                    if (!c.video.paused) c.video.pause();
                } else if (now-lastCorrection >= (rejoining ? 80 : 250) && leader.video.readyState>=3 && c.video.readyState>=3) {
                    // Ease a muted follower back into sync. Repeated seeks
                    // empty the decoder queue and look like a series of cuts.
                    const skew=c.video.currentTime-c.start-elapsed;
                    const drift=Math.abs(skew);
                    const hard=drift>(rejoining ? .060 : .25);
                    const trim=!hard && drift>.04 ? Math.sign(skew)*.04 : 0;
                    const corrected=Math.max(.25,targetRate*(1-trim));
                    if (Math.abs(c.video.playbackRate-corrected)>.001) c.video.playbackRate=corrected;
                    // A slow muted decoder may look ready before catching up.
                    // Retry sustained skew at most once per second. Normal
                    // pacing or a new follower re-arms immediate correction.
                    if (!hard) correcting = null;
                    else if (correcting?.clip !== c || now-correcting.at >= 1000) {
                        c.video.currentTime=c.start+elapsed;
                        correcting = {clip:c, at:now};
                    }
                    lastCorrection=now;
                }
            }
            if (Math.abs(current-elapsed) >= .05) update(elapsed);
            timer = playbackFrame(tick);
        }
        Promise.all(clips.filter(c => current < c.length).map(c => c.video.play())).catch(failed);
        timer = playbackFrame(tick);
    }
    function render(view, split) {
        show('wipe', view === 'wipe');
        $('divider').style.left = split + '%';
        for (const c of clips) {
            const left = view==='wipe' ? (c.side==='b' ? split : 0) : (c.side===view ? 0 : 100);
            const right = view==='wipe' && c.side==='a' ? 100-split : 0;
            c.video.style.clipPath = 'inset(0 '+right+'% 0 '+left+'%)';
        }
    }
    show('empty',false);
    show('image',false);
    show('originals',true);
    display('identity','Source playback');
    slider.min = 0;
    slider.max = Math.round(duration*1000);
    slider.disabled = false;
    slider.setAttribute('aria-label','Elapsed source time');
    stepLabels('s');
    seek(0);
    function seekDeck(side,us) {
        const clip=clips.find(c=>c.side===side);
        const elapsed=us/1e6-clip?.start;
        if (!clip || elapsed<0 || elapsed>clip.length) return;
        player.stop();
        seek(elapsed);
    }
    const hasLevel=value=>clips.every(c=>Math.abs(c.video.volume-value)<=.001);
    return {play, pause, speed, listen, seek, render, seekDeck, hasLevel};
}
function openSource(clip, controller) {
    const {video, side, start, url} = clip;
    const name = side.toUpperCase();
    const {signal} = controller;
    return new Promise((resolve,reject) => {
        check(signal);
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, {once:true});
        function fail(message) {
            const error = new ClipError(name+' · '+message);
            if (signal.aborted) return;
            if (task?.controller === controller) controller.abort(error);
            else {
                reset('Playback stopped',error.message);
                status(error.message,true);
                sync();
            }
        }
        video.muted = video.defaultMuted = video.playsInline = true;
        video.disableRemotePlayback = video.disablePictureInPicture = true;
        video.preload = 'auto';
        video.onerror = () => fail('Cannot play this file. Try a local H.264 MP4.');
        video.onloadedmetadata = () => {
            // Playback and ENC use different decoders. Offer a check only for
            // a complete local movie with an empty destination, never a URL.
            const other = side==='a'?'b':'a';
            const canCheck = !desktop && !files[other] && !fromURL[side] && fullFile(localFiles[side]) &&
                files[side]===localFiles[side] && ['video/mp4','video/quicktime'].includes(clip.mime) &&
                isSecureContext && globalThis.VideoEncoder && globalThis.VideoFrame;
            const problem = pictureSizeProblem(video, false, canCheck?other.toUpperCase():'');
            if (problem) return fail(problem);
            if (!Number.isFinite(video.duration) || video.duration <= 0) return fail('Choose a file with a known, positive duration.');
            if (start >= video.duration) return fail('Start must be before the end of this clip ('+video.duration.toFixed(3)+' s).');
            clip.length = Math.min(PLAY_SECONDS, video.duration-start);
            signal.removeEventListener('abort', abort);
            video.onresize = () => {
                if (!validSize(video,false)) fail('Picture size changed beyond the local playback limit.');
            };
            resolve();
        };
        // WebKit may defer loading a movie inside a hidden monitor. Let the
        // actual deck become visible before requesting the first picture.
        show('image',false);
        show('empty',false);
        show('originals',true);
        $('originals').append(video);
        video.src = url;
        video.load();
    });
}
function playbackTarget() {
    if (movie) return movie.sides.length===2 ? 'both' : movie.sides[0];
    if (!result) return null;
    if (!result.pairs.length) return sides[result.side];
    return sides.includes(player.view()) ? player.view() : 'both';
}
function mainTarget() {
    const loaded=sides.filter((side,i)=>files[side] || result?.sequences[i].length);
    return loaded.length===2?'both':loaded[0];
}
function playbackChanged() {
    const active=$('play').getAttribute('aria-pressed')==='true' && playbackTarget();
    if(movie && movie.playing!==!!active){
        movie.playing=!!active;
        const source=movie;
        if (active) queueMicrotask(()=>analyzeWhilePlaying(source));
        else source.reviewReady?.();
        const target=movie.sides.length===2?'both decks':'deck '+movie.sides[0].toUpperCase();
        const playing='Playing '+target+'. '+
            (Number.isFinite(PLAY_SECONDS)?'Playback limited to '+PLAY_SECONDS+' s. ':'')+
            'Pause or scrub, then press Play to resume.';
        if(active)status(playing);
        // A newer warning or saved cue takes priority over this label.
        else if($('status').textContent===playing)status('Paused '+target+'.');
    }
    for (const side of ['a','b','both']) {
        const key=$(side==='both'?'watch':'play-'+side);
        const target=side==='both'?mainTarget():side;
        const pressed=!!target && active===target;
        const action=pressed?'Pause':'Play';
        const label=side==='both'?action:action+' '+side.toUpperCase();
        if (key.textContent!==label) key.textContent=label;
        key.setAttribute('aria-label',side!=='both' || !target ? label :
            action+(target==='both'?' both decks':' deck '+target.toUpperCase()));
        key.setAttribute('aria-pressed',String(pressed));
    }
}
function playbackKeys(busy) {
    sides.forEach((side,i)=>{
        const key=$('play-'+side);
        const available=result?.sequences[i].length ? result.sequences[i].length>1 : !!files[side];
        key.disabled=busy || !available;
        key.title=!available ? (files[side]?'Too few preview pictures':'Load deck '+side.toUpperCase()) :
            result?.sequences[i].length?'Play this deck on the review timeline':
            fromURL[side] || recordings[side]?.video ? 'Prepare and play the decoded preview' : 'Play from this deck’s start';
    });
    const target=mainTarget();
    $('watch').dataset.target=target==='both'?'A+B':target?.toUpperCase() || 'Play';
    $('watch').disabled=busy || !target || (target!=='both' && $('play-'+target).disabled);
    $('watch').title=target==='both'?'Play or pause both decks':target?'Play or pause deck '+target.toUpperCase():'Load a video';
    playbackChanged();
}
function playReview(target) {
    if (target==='both' && !result.pairs.length) {
        status('These previews have no shared timeline. Play A or B independently.');
        return;
    }
    if (target!=='both' && result.sequences[sides.indexOf(target)].length<2) {
        status('Too few pictures to play this preview.',true);
        return;
    }
    if (target!=='both') player.changeMode(target);
    if (target!=='both' && sides.some(side=>$('sound-'+side).getAttribute('aria-pressed')==='true')) player.chooseSpeaker(target);
    if ($('play').getAttribute('aria-pressed')!=='true') $('play').click();
}
async function watch(target,bookmark) {
    if (task && !(movie && task.monitor===movie && !bookmark && playbackTarget()===target)) return;
    if (!bookmark && playbackTarget()===target && (movie || $('play').getAttribute('aria-pressed')==='true')) {
        $('play').click();
        return;
    }
    // Retain the measured map, review cursor, independent deck positions and
    // selected transport program. A playback shortcut never changes a score.
    if (result && (target==='both' ? result.pairs.length : result.sequences[sides.indexOf(target)].length))
        return playReview(target);
    // Choosing Wipe from a single local deck opens the second source.
    // A view change must leave paused playback paused.
    const joinPaused=target==='both' && movie?.sides.length===1 && $('play').getAttribute('aria-pressed')!=='true';
    const loaded=target==='both' ? sides : [target];
    if (loaded.some(side=>!files[side])) return;
    const source=target==='b' && !bookmark ? catalystSourceB() : null;
    if (target==='b' && (appleMovieB() || (source && catalystSourcePreviews.get(source)))) return run(false,'b','b');
    // Packet selections and bounded network excerpts use the existing local
    // preview decoder. Do not pass transport bytes to an HTML movie decoder.
    if (loaded.some(side=>fromURL[side] || recordings[side]?.video)) return run(false,target==='both'?false:target,target);
    const starts = bookmark?.starts ?? readStarts(false,loaded);
    if (!starts) return;
    const elapsed=movie && !bookmark ? $('timeline').valueAsNumber/1000 : 0;
    const speaker=sides.find(side=>$('sound-'+side).getAttribute('aria-pressed')==='true');
    parkVariant();
    const controller = new AbortController(), {signal} = controller;
    reset('Opening local video…','',!!source);
    status('Opening the local sources…');
    task = {controller, background:!!desktop, openingMovie:true,
        sameInput:!bookmark && !joinPaused && localPreviewAllowed() ? previewIdentity() : null};
    sync();
    const clips = [];
    let useLocalDecoder=false;
    signal.addEventListener('abort', () => {
        for (const {video,url} of clips) {
            video.onresize = video.onerror = video.onloadedmetadata = null;
            video.pause();
            video.removeAttribute('src');
            video.load();
            video.remove();
            // Let WebKit cancel the in-flight range read after detaching the video.
            setTimeout(() => URL.revokeObjectURL(url),500);
        }
    }, {once:true});
    try {
        useLocalDecoder=await schedule(controller, () => status('Queued for local playback…'), async () => {
            check(signal);
            if (source && !catalystSourcePreviews.has(source)) {
                // A Blob read can outlive Stop. Only the completed probe may
                // supply audio or route the current file to the local decoder.
                const stop=new AbortController();
                const abort=()=>stop.abort(signal.reason);
                signal.addEventListener('abort',abort,{once:true});
                const timeout=setTimeout(()=>stop.abort(),READ_LIMIT);
                try {
                    const cancelled=new Promise(resolve=>stop.signal.addEventListener('abort',()=>resolve(),{once:true}));
                    const read=import('./quick-encode.js?v=studio1815').then(({catalystSourcePreview})=>{
                        check(stop.signal);
                        return catalystSourcePreview(source,stop.signal);
                    });
                    const preview=await Promise.race([cancelled,read.catch(()=>undefined)]);
                    check(signal);
                    if (source!==catalystSourceB()) throw new ClipError('Deck B changed.');
                    if (!stop.signal.aborted && preview!==undefined) catalystSourcePreviews.set(source,preview);
                    if (preview) return true;
                } finally {
                    clearTimeout(timeout);
                    signal.removeEventListener('abort',abort);
                }
            }
            const types = await Promise.all(loaded.map(side => readHeader(files[side],side.toUpperCase(),signal)));
            check(signal);
            for (const [i,side] of loaded.entries()) {
                const playback=playableFile(files[side]);
                const url = URL.createObjectURL(playback.slice(0,playback.size,types[i]));
                clips.push({side,url,mime:types[i],start:starts[side]/1e6,video:document.createElement('video')});
            }
            const timeout = setTimeout(() => controller.abort(new ClipError('Local playback could not open the selected file in time.')), READ_LIMIT);
            try { await Promise.all(clips.map(c => openSource(c, controller))); }
            finally { clearTimeout(timeout); }
        });
        check(signal);
        if (!useLocalDecoder) {
            movie = {...sourceSession(clips,signal), sides:loaded, analyze:!bookmark, dispose:() => controller.abort()};
            if (elapsed>0 && clips.some(c=>elapsed<c.length)) movie.seek(elapsed);
            if (loaded.length===1 && sides.every(s=>files[s] && !fromURL[s] && !recordings[s]?.video)) {
                movie.openWipe=()=>watch('both');
            }
            player.activateSource(movie,!bookmark && !joinPaused);
            if (bookmark) {
                const label=bookmark.gap?'Saved gap · Unscored':'Saved pair '+(bookmark.index+1);
                display('identity',label+' · Source seek');
                bookmark.note.textContent='Paused at the saved times. Seeking is approximate.';
                status(label+' · '+bookmark.note.textContent+(bookmark.gap?
                    ' Analyze to check the gap.':' Compare clips to verify the preview pair.'));
            } else if (joinPaused) status('Paused · A/B. Press Play to continue.');
            if (speaker) player.chooseSpeaker(target==='both'?speaker:target);
        }
    } catch (e) {
        const reason = signal.aborted ? signal.reason : e;
        const message = reason instanceof ClipError || reason instanceof QueueError ? reason.message :
            signal.aborted ? 'Playback cancelled.' : 'Could not open local playback. Try a supported MP4.';
        controller.abort();
        reset('Playback stopped',message);
        status(message,true);
    } finally {
        const retry=task.retryVisible;
        task = null;
        sync();
        if (retry?.()) {
            interruptedPreview=retry;
            queueMicrotask(resumeInterruptedPreview);
        }
    }
    if (useLocalDecoder && !signal.aborted && source===catalystSourceB()) return run(false,'b','b');
}
// Play stays immediate. The original video owns the monitor until the user
// pauses or reaches the end. Presentation of a new report must not rewind it.
function analyzeWhilePlaying(source) {
    if (!source.analyze || source!==movie || result || task || document.hidden ||
        !localPreviewAllowed() || document.querySelector('dialog[open]') || !updateLength()) return;
    void run(false,!files.a || !files.b,null,true,source);
}
async function handBackMonitor(source,signal) {
    while (source.playing) {
        check(signal);
        compareLamps('Analysis ready · pause to review');
        status('Analysis ready. Pause to see the report or keep playing.');
        await new Promise((resolve,reject)=>{
            function finish() {
                signal.removeEventListener('abort',finish);
                delete source.reviewReady;
                if (signal.aborted) reject(signal.reason);
                else resolve();
            }
            source.reviewReady=finish;
            signal.addEventListener('abort',finish,{once:true});
        });
    }
}
async function run(demo, inspect = false, autoplay = null, automatic = false, monitor = null) {
    cancelPreviewStart();
    if (task || (!demo && !(inspect ? files.a || files.b : files.a && files.b))) return;
    // true inspects all loaded clips independently. A letter scopes the job
    // to one deck, without changing either input, start point or B selection.
    const decks=sides.includes(inspect) ? [inspect] : sides;
    if (!demo && decks.some(k => files[k] && !fromURL[k]) && !updateLength()) {
        status($('span').validationMessage,true);
        $('span').focus();
        return;
    }
    const starts = readStarts(demo,decks);
    if (!starts) return;
    const settings=!demo && !inspect && comparisonFiles() ? comparisonSettings() : null;
    const order=defaultPreview(settings) ? activeSchedule() : null;
    const checkOrder=()=>{
        if (order && (order!==activeSchedule() || !sameComparison(settings,settings)))
            throw new ClipError('The selected encode changed. Reopen it to compare the current files.');
    };
    if (inspect) parkVariant();
    else if (!demo) invalidateComparisons('b',true); // A cancelled retry keeps the last complete measurement.
    if (demo) clearVariants();
    if (demo) for (const side of sides) {
        choose(side,null);
        $('pick-'+side).classList.add('picked');
        display('name-'+side,side==='a'?'Test card · Master':'Test card · Copy');
    }
    if(!demo)for(const side of sides){feedState[side].input.value='';feedState[side].box.open=false}
    const controller = new AbortController();
    const {signal} = controller;
    // The automatic review resets the monitor again just after committing a copy.
    const keepSpeaker=(!demo && automatic && sides.some(side=>localEncodes.has(localFiles[side]))) ||
        (inspect==='b' && autoplay==='b' && !!catalystSourcePreviews.get(catalystSourceB()));
    let measured=null;
    try {
        task = {demo, controller, automatic, monitor, analysis: !demo && !autoplay,
            playDeck:autoplay,
            comparing: !inspect && !demo, background: !demo && (!!desktop || (!inspect && programFilePair()))};
        if (automatic && localPreviewAllowed()) task.sameInput=previewIdentity();
        if (!monitor) reset(demo ? 'Preparing the moving test card…' : 'Checking clips…','',keepSpeaker);
        status('Preparing local previews…');
        sync();
        if (task.comparing) {
            if (queueVmaf.checked && !queueVmaf.disabled) vmaf.queue(true);
            else offerQuality();
        }
        if (!demo && !automatic && !hasLiveInput() && $('auto-audio').checked) desk.prepareAudio();
        compareLamps('Preparing previews');
        let endFailed = false;
        const staged = await schedule(controller, position => {
            const message = position ? 'Queued · position ' + position : 'Queued for comparison';
            display('placeholder', message);
            compareLamps(message);
            display('help', 'Starts automatically when a slot opens.');
            status(message + ' · Choose Stop to leave the queue.');
        }, async () => {
            check(signal);
            display('placeholder', demo ? 'Preparing the moving test card…' : 'Checking clips…');
            compareLamps('Preparing previews');
            status('Preparing local previews…');
            if (desktop && task.background && decks.some(side=>files[side] && !fromURL[side])) {
                task.nativeJob = true;
                await nativeRequest(signal,{op:'begin'});
            }
            let {sequences, skipped, truncated, seek, identical, partial, reason, metadata} = demo ? {sequences:await example(signal)} : await localClips(signal,starts,inspect,task,false,order);
            check(signal);
            checkOrder();
            compareLamps(order?'Checking encoder order':'Aligning samples');
            display('placeholder', order?'Checking encoder order…':'Aligning samples…');
            display('help', order?'Verifying both picture clocks':'FrameAlign · Rust in WebAssembly');
            status(inspect?'Inspecting the selected video…':'Comparing both sequences…');
            // A verified self-comparison has one shared sample sequence. Even
            // repeated or black pictures have known positions in this case.
            const shared = identical && sequences[0] === sequences[1];
            const recorded=order && !reason && !shared && !seek && ![...skipped,...partial,...truncated].some(Boolean)
                ? previewEncodeOrder(order,sequences,metadata) : null;
            if (order && !reason && !recorded) reason='The preview clocks could not verify this encode';
            let windowCoverage = reason || shared || demo || recorded ? undefined : sequences.map(seq=>new Uint8Array(seq.length));
            let pairs = reason ? [] : recorded ? recorded : shared
                ? sequences[0].map((_,i)=>({reference:i,candidate:i,distance:0}))
                : await compareWindows(sequences,starts,signal,metadata?.every(m=>m?.fileDecode),windowCoverage);
            if (windowCoverage && !seek && !partial.some(Boolean) && !truncated.some(Boolean)) {
                const retry=await retryMissedMP4({sequences,metadata,pairs,windowCoverage,skipped},starts,signal);
                if (retry) {
                    ({sequences,metadata,pairs,windowCoverage,skipped}=retry);
                    task.commitReference=null;
                }
            }
            // Only the thumbnails were needed for matching. Keep previews for review.
            if (metadata?.[0]?.fileDecode) for (const seq of sequences) for (const row of seq) delete row.thumbnail;
            check(signal);
            compareLamps('Measuring picture activity');
            display('placeholder','Measuring picture activity…');
            await prepareActivity(sequences, signal);
            check(signal);
            checkOrder();
            const data = {...summarize(sequences, pairs),reason,starts,metadata};
            if (recorded) data.encodeOrder=order.provenance;
            if (windowCoverage) data.windowCoverage=windowCoverage;
            // Track the selection, including the chosen service. Replacing the
            // source invalidates the relationship even for an identical name.
            if (!recorded && !demo && !reason && !seek && ![...skipped,...partial,...truncated].some(Boolean) &&
                sides.some(hasLocalCopy) && data.gaps.length) {
                const hints=likelyCopyPairs(data);
                if (hints.size) data.copyHints=hints;
            }
            if (demo) data.tones = demoTones(sequences);
            return {data, skipped, truncated, seek, identical, partial};
        }).finally(async () => {
            // Release the decoder even after cancellation. Give cleanup its
            // own bounded request so a late Stop cannot skip the end message.
            if (!task.nativeJob) return;
            try { await nativeRequest(new AbortController().signal,{op:'end'}); }
            catch { endFailed = true; }
        });
        // A queued job can still be cancelled during release or Mac cleanup.
        // Publish the report, exports and caches together after that last await.
        check(signal);
        if (endFailed) throw new ClipError('The Mac decoder could not finish. No comparison was saved.');
        let cursor;
        if (monitor) {
            await handBackMonitor(monitor,signal);
            check(signal);
            if (movie!==monitor || !task.sameInput?.()) return;
            const view=player.view(), side=sides.includes(view)?sides.indexOf(view):sides.indexOf(monitor.sides[0]);
            const sequence=staged.data.sequences[side];
            if (sequence.length) cursor={view,side,time:Math.min(sequence.at(-1).timeUs,
                Math.max(sequence[0].timeUs,starts[sides[side]]+$('timeline').valueAsNumber*1000))};
            reset('Opening report…','',true);
        }
        checkOrder();
        result = staged.data;
        present(demo, staged.skipped, staged.truncated, staged.seek, staged.identical, staged.partial);
        if (cursor) {
            seekTime(cursor.side,cursor.time);
            if (result.pairs.length && sides.includes(cursor.view)) player.changeMode(cursor.view);
        }
        if (settings) {
            markComplete(settings);
            if (completed) {
                resumeBatchPosition(settings);
                if (savedPair?.resume!=null) {
                    const {index,gap}=savedPair.resume;
                    savedPair.resume=null;
                    restorePair(savedPair,index,gap);
                }
            }
        }
        task.commitReference?.();
        measured=result;
        if (!offer.hidden) $('extra-report').before(offer);
    } catch (e) {
        const reason = signal.aborted ? signal.reason : e;
        const message = reason instanceof ClipError || reason instanceof QueueError ? reason.message : signal.aborted ? 'Comparison cancelled.'
            : 'Could not compare the samples. Try a supported browser with WebAssembly enabled and two short, playable clips.';
        if (monitor && monitor===movie) {
            status(task.next?.length?'Source playback.':message,!task.next?.length);
        } else if (task.next?.length) {
            reset('Ready to analyze','Ready to play.',keepSpeaker);
            status('Ready to play.');
        } else {
            reset('Comparison stopped', message,keepSpeaker);
            status(message, true);
        }
    } finally {
        const {next,scoreOnHide,retryVisible}=task;
        task = null;
        resumeSummaryAfterPreview();
        compareLamps();
        if (next) for (const action of next) queueMicrotask(action);
        sync();
        if (scoreOnHide && !next) queueScannedPair();
        if (!next && retryVisible && !measured && retryVisible()) {
            interruptedPreview=retryVisible;
            status('Analysis interrupted. It will restart when this tab is visible.');
            queueMicrotask(resumeInterruptedPreview);
        }
        if (completed && !signal.aborted) document.dispatchEvent(new Event('benchmeasured'));
    }
    if (!measured) dismissQuality();
    if (measured && !demo && !signal.aborted && result===measured) {
        if (autoplay && (desktop || !document.hidden)) playReview(autoplay);
        try { await afterMeasurement(measured,inspect); }
        catch { if (result===measured) status('Extra analysis stopped. The picture report is still available.',true); }
    }
}
function download() {
    if (!result?.pairs.length) return;
    const {sequences:[a,b], pairs} = result;
    const rows = ['a_sample,b_sample,a_time_us,b_time_us,b_minus_a_us,hash_distance,preview_rgb_mse,preview_psnr_db,a_capture_warning,b_capture_warning,a_truncated,b_truncated,seek_preview,identical_files,a_partial,b_partial'];
    if (result.encodeOrder) rows[0]=rows[0].replace('hash_distance','pair_basis');
    const trace=result.metadata?.some(m=>m?.scan);
    if (trace) for (const side of sides)
        rows[0]+=','+['scan','source_index','source_pts','time_base','field'].map(k=>side+'_'+k).join(',');
    const fitted=result.metadata?.some(m=>m?.picture);
    if (fitted) rows[0]+=',a_picture,b_picture';
    const preparation=fitted ? result.metadata.map(m=>m.picture?.summary.replace(/,/g,'/')) : [];
    const fields=(s,i)=>{
        const scan=result.metadata[i].scan;
        return [scan?.mode ?? 'off',s.origin?.sourceIndex,s.origin?.sourcePts,scan?.timeBase,
            s.origin?.field];
    };
    for (const p of pairs) {
        const left = a[p.reference], right = b[p.candidate];
        rows.push([p.reference+1,p.candidate+1,left.timeUs,right.timeUs,right.timeUs-left.timeUs,result.encodeOrder?'encoder_order':p.distance,
            p.mse.toFixed(6),p.mse === 0 ? 'Inf' : (10*Math.log10(255*255/p.mse)).toFixed(4),
            ...result.skipped.map(Number),...result.truncated.map(Number),Number(result.seek),
            Number(result.identical),...result.partial.map(Number),
            ...(trace ? [...fields(left,0),...fields(right,1)] : []),...preparation].join(','));
    }
    saveRows(rows,'videobench-pairs.csv');
}
// Keep short confirmations by the controls, including inside a modal or full screen.
const receipt=document.createElement('div');
receipt.id='action-receipt';
receipt.setAttribute('role','status');
let clearReceipt;
function feedback(message) {
    clearTimeout(clearReceipt);
    const host=document.querySelector('dialog[open]') || document.fullscreenElement || document.body;
    if (receipt.parentNode!==host) host.append(receipt);
    receipt.hidden=false;
    receipt.textContent=message;
    clearReceipt=setTimeout(()=>{receipt.hidden=true;},2800);
}
// Review exports always keep unresolved pictures. They use the same clock
// as Show gaps regardless of the operator's playback speed or loop state.
function reviewWindow(data,start,seconds) {
    const {steps,matched}=review||reviewSteps(data);
    const from=start?(gapStep?steps.indexOf(gapStep):matched[picturePosition]):0;
    const limit=steps[from].elapsed+seconds*1000000;
    let end=from+1;
    while (end<steps.length && end-from<3600 && steps[end].elapsed<limit) end++;
    const last=steps[end-1].elapsed;
    const tail=end>1 ? last-steps[end-2].elapsed : 125000;
    const next=steps[end]?.elapsed??(last+tail);
    const endUs=Math.min(limit,next);
    const events=steps.slice(from,end).map(step=>({timeUs:step.elapsed,step}));
    return {events,endUs,more:from>0 || end<steps.length || next>limit,estimated:end===steps.length && next<=limit};
}
// Do not copy monitor pixels. Compose from the original preview pictures
// into a separate canvas, leaving wipe, cursor, CSV and scoring untouched.
function copyPainter(canvas,first,{mode,split,shape,crop,includeScores,overlay}) {
    const sample=first.frames.find(Boolean).image;
    const portrait=shape==='tall' || (shape==='auto' && sample.height>sample.width);
    canvas.width=shape==='square'?960:portrait?720:1280;
    canvas.height=shape==='square'?960:portrait?1280:720;
    const {width:w,height:h}=canvas, pen=canvas.getContext('2d',{alpha:false});
    const picture=document.createElement('canvas');
    picture.width=sample.width; picture.height=sample.height;
    const source=picture.getContext('2d',{alpha:false});
    const line=portrait?29:28;
    const zone=h-line*(includeScores?7:3)-18;
    const scale=(crop?Math.max:Math.min)(w/sample.width,zone/sample.height);
    const pw=Math.round(sample.width*scale), ph=Math.round(sample.height*scale);
    const x=Math.floor((w-pw)/2), y=Math.floor((zone-ph)/2);
    // Position the split within the visible area even after center cropping.
    const cut=Math.max(0,x)+Math.min(w,pw)*split/100;
    const ratio=(cut-x)*100/pw;
    // Lay out the selected service over the visible picture, including when
    // a vertical crop would cut away the original caption positions.
    const text=overlay && document.createElement('canvas');
    if (text) {
        text.width=Math.min(w,pw);
        text.height=Math.min(zone,ph);
    }
    return ({frames,lines,paired})=>{
        const [a,b]=frames;
        pen.fillStyle='#050b0f';pen.fillRect(0,0,w,h);
        // A single-deck export must never substitute the other deck's picture.
        const missing=(mode==='a' && !a) || (mode==='b' && !b);
        const view=missing?mode:paintPreview(source,a?.image,b?.image,mode,ratio,paired);
        if (missing) {
            pen.font='600 32px monospace';
            pen.fillStyle='#ffc391';
            pen.textAlign='center';
            pen.textBaseline='middle';
            pen.fillText('No '+mode.toUpperCase()+' picture',w/2,zone/2);
            pen.textAlign='start';
        } else {
            pen.drawImage(picture,x,y,pw,ph);
            if (view==='wipe' && split>0 && split<100) {
                pen.fillStyle='#f4fafb';
                pen.fillRect(Math.round(cut)-1,Math.max(0,y),2,Math.min(ph,zone));
            }
            if (overlay?.render(text,frames)) pen.drawImage(text,Math.max(0,x),Math.max(0,y));
        }
        const label=view==='wipe'?'A '+split+'% / B '+(100-split)+'%':view==='delta'?'DIFFERENCE ×8':view.toUpperCase();
        pen.fillStyle='#0b1b23';pen.fillRect(0,zone,w,h-zone);
        pen.fillStyle=paired?'#94ebce':'#ffc391';pen.fillRect(0,zone,w,3);
        pen.textBaseline='middle';
        pen.font='600 '+(portrait?21:24)+'px monospace';
        const header='VideoBench   PREVIEW   '+label+(lines[4]?'   '+lines[4]:'');
        [header,...lines.slice(0,4),...lines.slice(5)].forEach((text,i)=>{
            pen.fillStyle=i===0?'#95ebcf':i===2&&!paired?'#ffbf86':'#f0f7fc';
            pen.fillText(text,22,zone+line*(i+.5)+9,w-44);
        });
    };
}
function mountReviewCopy() {
    const dialog=$('copy-review'), start=$('copy-cursor'), save=$('copy-save'), build=$('copy-build');
    const canvas=$('copy-screen'), progress=$('copy-progress'), close=$('copy-close');
    const shape=$('copy-shape'), view=$('copy-view'), length=$('copy-length');
    const split=$('copy-split'), scores=$('copy-scores'), fit=$('copy-fit');
    const remember=$('copy-remember'), captions=$('copy-captions');
    const sound=$('copy-sound');
    const controls=[start,shape,view,length,split,scores,fit,remember,captions,sound];
    function soundSource(k,events) {
        if (!k) return null;
        const i=sides.indexOf(k), info=result.metadata?.[i], local=localFiles[k];
        if (!local || !info || fromURL[k] || info.remote || info.scan?.active || info.overview) return null;
        const selection=info.ts && recordings[k]?.selection;
        if (info.ts && (!selection || !Number.isSafeInteger(info.originUs))) return null;
        const file=selection?.file || local;
        if (!(file instanceof File) || file.size>256*1024*1024) return null;
        const time=event=>result.sequences[i][event.step.indices[i]]?.timeUs;
        const startUs=time(events[0]);
        // An unscored picture can still have a clock. A missing picture or
        // an edit that changes the clock must never borrow another tape's audio.
        if (!Number.isSafeInteger(startUs) || startUs<0 || events.some(e=>{
            const us=time(e);
            return !Number.isSafeInteger(us) || Math.abs(us-startUs-(e.timeUs-events[0].timeUs))>2000;
        })) return null;
        return {file,selection,originUs:info.originUs,startUs};
    }
    const overlays=new Map();
    let job, prepared, draft;
    // Explicit consent is for this dialog and service only. The monitor
    // selection and the seven saved settings never enable a burn-in.
    function textOptions(selected='') {
        overlays.clear();
        captions.replaceChildren(new Option('Off',''));
        const only=view.value==='wipe' ? (split.value==='0'?'b':split.value==='100'?'a':null) : view.value;
        for (const k of sides) {
            if (sides.includes(only) && only!==k) continue;
            const overlay=tapeText.reviewOverlay(k);
            if (!overlay) continue;
            overlays.set(k,overlay);
            captions.add(new Option(k.toUpperCase()+' · '+overlay.label,k));
        }
        captions.parentElement.hidden=!overlays.size;
        if (overlays.has(selected)) captions.value=selected;
    }
    // Keep only bounded controls. No rendered pictures, output URLs or text
    // belong in the draft, even when a saved tape has been edited.
    function valid(d) {
        return d && Object.getPrototypeOf(d)===Object.prototype && Object.keys(d).length===7 &&
            ['a','b','wipe','delta'].includes(d.view) &&
            ['auto','wide','square','tall'].includes(d.shape) && ['fit','crop'].includes(d.fit) &&
            [1,15,30,120].includes(d.length) && Number.isInteger(d.split) && d.split>=0 && d.split<=100 &&
            typeof d.cursor==='boolean' && typeof d.scores==='boolean';
    }
    function updateDraft() {
        const values={view:view.value,shape:shape.value,fit:fit.value,length:Number(length.value),
            split:Number(split.value),cursor:start.checked,scores:scores.checked};
        draft=remember.checked && valid(values)?values:undefined;
    }
    function clearFile() {
        if (save.hasAttribute('href')) {
            const url=save.href;
            setTimeout(()=>URL.revokeObjectURL(url),30000);
            save.removeAttribute('href');
        }
        save.hidden=true;
    }
    function resetCopy() {
        job?.abort();
        job=null;
        prepared=null;
        sound.value='';
        overlays.clear();
        captions.replaceChildren(new Option('Off',''));
        clearFile();
        canvas.width=canvas.height=1;
        if (dialog.open) dialog.close();
    }
    function prepare() {
        clearFile();
        progress.hidden=true;
        build.hidden=false;
        for (const control of controls) control.disabled=false;
        close.textContent='Close';
        if (!result?.pairs.length || movie) return resetCopy();
        const {events,endUs,more,estimated}=reviewWindow(result,start.checked,Number(length.value));
        const first=reviewInfo(result,events[0].step,qualityModel.value,scores.checked);
        const ratio=Number(split.value);
        $('copy-balance').hidden=view.value!=='wipe';
        display('copy-percent',ratio+'% / '+(100-ratio)+'%');
        const paint=copyPainter(canvas,first,{
            mode:view.value,split:ratio,shape:shape.value,crop:fit.value==='crop',includeScores:scores.checked,
            overlay:overlays.get(captions.value)
        });
        paint(first);
        const choice=sound.value;
        for (const k of sides) {
            const option=sound.querySelector('option[value="'+k+'"]');
            option.disabled=!soundSource(k,events);
        }
        const selected=soundSource(choice,events);
        display('copy-contents',(choice?'Tape '+choice.toUpperCase()+' sound requested':'Silent MP4')+
            (captions.value?' · Text burned into picture.':' · No caption track.')+' Review before sharing.');
        prepared={data:result,events,endUs,paint,includeScores:scores.checked,selected,choice};
        const side=first.frames[1] && (view.value==='b' || !first.frames[0])?1:0;
        display('copy-info',events.length+' pictures · '+((endUs-events[0].timeUs)/1e6).toFixed(3)+' s · '+
            canvas.width+' × '+canvas.height+' · From '+'AB'[side]+' '+counter(first.frames[side])+
            (more?' · Excerpt only':'')+(estimated?' · Final hold estimated':''));
        build.disabled=!globalThis.VideoEncoder || !globalThis.VideoFrame || !isSecureContext;
        if (choice && !selected) {
            build.disabled=true;
            display('copy-status','This tape needs a continuous local picture clock. Choose Silent, the other tape or a shorter excerpt.');
        } else display('copy-status',build.disabled?'This browser needs secure WebCodecs video encoding. Open this comparison in a compatible browser.':
            [...sound.options].slice(1).every(o=>o.disabled)?'Sound needs a continuous local picture clock. Try a shorter excerpt.':'');
    }
    $('copy-open').onclick=()=>{
        if (task || !result?.pairs.length || movie) return feedback('Finish the comparison before creating a review copy.');
        player.stop();
        remember.parentElement.hidden=!comparisonSnapshot() || sides.some(k=>fromURL[k]) ||
            (desktop?sides.some(k=>isTransportPreview(localFiles[k])):!canSavePreview(localFiles));
        remember.checked=!!draft;
        start.checked=draft?.cursor ?? false;
        scores.checked=draft?.scores ?? true;
        view.value=draft?.view ?? player.view();
        shape.value=draft?.shape ?? 'auto';
        fit.value=draft?.fit ?? 'fit';
        length.value=draft?.length ?? '120';
        split.value=draft?.split ?? $('split').value;
        sound.value='';
        textOptions();
        prepare();
        dialog.showModal();
    };
    for (const control of controls) control.oninput=()=>{
        if (control===view || control===split) textOptions(control===view?'':captions.value);
        updateDraft();
        if (control!==remember) prepare();
    };
    close.onclick=resetCopy;
    dialog.oncancel=resetCopy;
    window.addEventListener('pagehide',resetCopy);
    build.onclick=async()=>{
        if (!prepared || job || result!==prepared.data) return;
        const {data,events,endUs,paint,includeScores,selected,choice}=prepared;
        if (choice && (!selected || soundSource(choice,events)?.file!==selected.file)) return resetCopy();
        const controller=job=new AbortController(), {signal}=controller;
        for (const control of controls) control.disabled=true;
        build.disabled=true;
        close.textContent='Cancel';
        progress.hidden=false;progress.max=events.length;progress.value=0;
        display('copy-status',choice?'Checking tape '+choice.toUpperCase()+' sound…':'Preparing review pictures…');
        try {
            // Freeze the measurement snapshot before scoring can finish in the background.
            const pictures=events.map(({step})=>reviewInfo(data,step,qualityModel.value,includeScores));
            const {encodeReviewCopy}=await import('./quick-encode.js?v=studio1815');
            signal.throwIfAborted();
            const file=await encodeReviewCopy({canvas,events,endUs,signal,sound:selected,draw:i=>paint(pictures[i]),
                onProgress:(done,total)=>{
                    if (signal.aborted) return;
                    progress.value=done;
                    display('copy-status','Encoding picture '+done+' of '+total);
                }});
            if (signal.aborted || result!==data) return;
            save.href=URL.createObjectURL(file);
            save.download=file.name;
            save.hidden=false;
            build.hidden=true;
            display('copy-status','Review copy ready · '+(file.size/1048576).toFixed(2)+' MiB'+
                (choice?' · Tape '+choice.toUpperCase()+' sound':''));
        } catch (e) {
            if (!signal.aborted) display('copy-status','Review copy stopped. '+e.message);
        } finally {
            if (job===controller) {
                job=null;
                progress.hidden=true;
                close.textContent='Close';
                for (const control of controls) control.disabled=false;
                build.disabled=false;
            }
        }
    };
    return {
        reset(){draft=undefined;resetCopy();},
        textChanged(k){
            if (!dialog.open) return;
            if (captions.value===k) return resetCopy();
            textOptions(captions.value);
        },
        snapshot:()=>draft,
        restore(values){if (valid(values)) draft=values;}
    };
}
const reviewCopy=mountReviewCopy();
// Share the encoder's File download path. Never rebuild a clip from pictures
// or packet views. The original container, audio and other tracks travel together.
function downloadClip(file,host) {
    const link=document.createElement('a'), url=URL.createObjectURL(file);
    try {
        link.href=url;
        link.download=file.name;
        host.append(link);
        link.click();
    } finally {
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
    }
}
function streamClip({side,source,file,selection,header,pending,cancel}) {
    const r=recordings[side];
    const unavailable=note=>({note});
    if (cancel.signal.aborted || (r?.file ?? localFiles[side])!==source && !fromURL[side])
        return unavailable('This tape changed. Reopen Stream info.');
    if (hlsSegments.has(source) || /\.(?:m3u8|m4s|mpd)$/i.test(source.name))
        return unavailable('Playlist preview only. Open the complete recording.');
    if (fromURL[side]) return unavailable(directClips.has(source) && !desktop ?
        'Choose Record clip to add this download to the tape first.' : 'Open a complete local clip to download it.');
    if (!(source instanceof File) || !source.size || !source.name || source.transportTrim ||
        (side==='b' && savedB) || r?.reviewOnly || savedVideoOnly(r) || r?.replay?.pick?.kind==='selected-video')
        return unavailable('This view has no complete local file. Open the original recording.');
    // Resolve before filename-based review checks. Only the exact local
    // playback File (or the selected TS recording) owns this download.
    const delivery=!desktop && localPackages.get(source);
    const complete=source===file && !packetOnly[side] && files[side] &&
        (files[side]===source || (!(files[side] instanceof File) && files[side].size===source.size));
    if (delivery && !r) {
        if (!complete)
            return unavailable('Review changed. Reopen Stream info.');
        return delivery;
    }
    // The verified AV1 file belongs only to its accepted playback File.
    // A renamed or reimported preview cannot acquire this original.
    const original=av1Deliveries.get(source)?.original;
    if (original && side==='b' && source===file && files.b===source && !r && !packetOnly.b)
        return {file:original,note:'AV1 original · All tracks. The player shows an H.264 copy.'};
    if (av1Deliveries.has(source) || playbackProxy(side) ||
        (/\(AV1 playback\)\.mp4$/i.test(source.name) && header?.video?.codec!=='av01'))
        return unavailable('H.264 playback copy. Use the original AV1 file.');
    if (isTransportPreview(source) || /\(TS (?:preview|copy \d+ · P\d+(?: · video only)?)\)\.mp4$/i.test(source.name))
        return unavailable('Program preview only. Open the original TS recording.');
    if (/^VideoBench-(?:TS|HLS)-Review-.*\.mp4$/i.test(source.name))
        return unavailable('MP4 review copy only. Use the saved TS or HLS folder.');
    if (r) {
        if (!selection || selection!==r.selection || selection.file!==source || !r.video ||
            file!==r.video || localFiles[side]!==file || r.loading)
            return unavailable('Choose a program in a complete local TS recording first.');
        return delivery || {file:source,note:'Full TS recording · All programs and tracks.'};
    }
    if (!complete)
        return unavailable('Open the complete local clip first.');
    if (header?.missingMedia)
        return unavailable('Missing media from the movie index. Choose the complete file.');
    if (header?.mediaData===false)
        return unavailable('Movie headers only. Open a complete recording with media data.');
    if (!header?.video && !localEncodes.has(source) && !deviceTakes.has(source))
        return unavailable(pending?'Checking clip…':'No verified video track. Open the original clip.');
    return {file:source,note:'Complete clip · All tracks.'};
}
let downloadRevision=0;
function selectedTransport({side,source,file,selection,ts,cancel}) {
    const r=recordings[side], original=originalTransports.get(selection);
    if (!desktop || !ts || !selection || !original || cancel.signal.aborted ||
        nativePrograms[side]!==selection || selected[side]!==selection ||
        fromURL[side] || original.file!==source || localFiles[side]!==source || source!==file ||
        r?.selection!==selection || r.file!==source || r.reviewOnly || r.loading ||
        source.transportTrim || hlsSegments.has(source) || (side==='b' && savedB) ||
        isTransportPreview(source) || !/\(TS copy \d+ · P\d+(?: · video only)?\)\.mp4$/i.test(source.name)) return;
    return original;
}
async function bindStreamDownload(state) {
    const revision=++downloadRevision;
    const button=$('stream-download'), note=$('stream-download-note'), dialog=$('format-view');
    button.onclick=null;
    button.disabled=true;
    note.textContent='';
    if (!state) return;
    const id=deckId[state.side], clip=streamClip(state);
    note.textContent=clip.note;
    if (!clip.file) {
        if (!desktop || !state.ts || !state.selection || state.selection!==selected[state.side]) return;
        const active=()=>revision===downloadRevision && deckId[state.side]===id &&
            dialog.open && dialog.dataset.side===state.side && !state.cancel.signal.aborted;
        if (!await state.selection || !active()) return;
        const original=selectedTransport(state);
        if (!original) return;
        const noteBase='Original TS · '+original.bytes.toLocaleString()+' bytes · All programs and tracks.';
        note.textContent=noteBase+' Choose a folder to save a copy.';
        button.disabled=false;
        button.onclick=async()=>{
            if (!active() || button.disabled || original!==selectedTransport(state)) return;
            button.disabled=true;
            note.textContent='Saving the original TS…';
            let result;
            try {
                result=await desktop.postMessage({op:'saveOriginalTS',side:state.side,ticket:original.ticket});
            } catch { /* A changed file or lost access cannot fall back to the MP4. */ }
            if (!active() || original!==selectedTransport(state)) return;
            note.textContent=result===true ? 'Saved. '+noteBase :
                result===false ? 'Canceled. '+noteBase :
                result==='changed' ? 'This tape changed. Reopen Stream info.' :
                result==='exists' ? 'That file already exists. Choose a different folder.' :
                'Could not save the original TS. Check access and free space, then reopen the recording.';
            button.disabled=false;
        };
        return;
    }
    const grant=desktop && selected[state.side];
    const current=()=>dialog.open && dialog.dataset.side===state.side && deckId[state.side]===id &&
        (!desktop || selected[state.side]===grant) && streamClip(state).file===clip.file;
    if (desktop) {
        note.textContent='Checking file access…';
        const allowed=await grant;
        if (revision!==downloadRevision || !current()) return;
        if (allowed!==true) {
            note.textContent='File access unavailable. Choose the original on this Mac again.';
            return;
        }
        note.textContent=clip.note;
    }
    button.disabled=false;
    button.onclick=()=>{
        if (revision!==downloadRevision) return;
        if (!current()) {
            button.disabled=true;
            note.textContent='This tape changed. Reopen Stream info.';
            return;
        }
        try {
            downloadClip(clip.file,dialog);
            note.textContent='Download requested · '+clip.note;
        } catch {
            note.textContent='Could not start the download. Check download permissions and retry.';
        }
    };
}
function requestDownload(filename,content,type) {
    const link=document.createElement('a');
    try {
        link.href=URL.createObjectURL(new Blob([content],{type}));
        link.download=filename;
        (document.querySelector('dialog[open]') || document.body).append(link);
        link.click();
        feedback('Download requested · '+filename);
    } catch {
        feedback('Could not start the download. Check download permissions and retry.');
    } finally {
        link.remove();
        if(link.href) setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }
}
function saveRows(rows,filename) {
    requestDownload(filename,rows.join('\r\n')+'\r\n','text/csv');
}
$('split').addEventListener('input', wipe);
// Only the initial Play opens files. The monitor owns playback once ready.
$('watch').addEventListener('click', () => {
    if (!$('play').disabled) return $('play').click();
    watch(mainTarget());
});
for (const side of sides) $('play-'+side).addEventListener('click',()=>watch(side));
// Source playback has no frame index. Once analyzed, navigate only the
// previews actually retained, including unpaired frames when Show gaps is on.
function stepLabels(unit) {
    const item=unit==='pair'?'matched preview pair':'sampled preview frame';
    for(const back of [true,false]){
        const key=$(back?'prev':'next');
        const label=unit==='s'?(back?'Back':'Forward')+' one second':(back?'Previous ':'Next ')+item;
        key.querySelector('span').textContent=(back?'−1 ':'+1 ')+unit;
        key.setAttribute('aria-label',label);
        key.setAttribute('aria-keyshortcuts',back?'ArrowLeft ,':'ArrowRight .');
        key.title=label+' ('+(back?'←':'→')+')'+(unit==='s'?' · Analyze to step through previews':'');
    }
}
function scrub(delta) {
    const pos = Number($('timeline').value);
    if (movie) movie.seek(pos/1000 + delta);
    else if(review)reviewVisit($('review-timeline').valueAsNumber-1+delta);
    else visit(pos - 1 + delta);
}
$('review-timeline').oninput=()=>{player.stop();scrub(0)};
$('timeline').addEventListener('input', () => scrub(0));
const monitorPanel=$('timeline').closest('.review');
for(const key of [$('prev'),$('next')]){
    key.addEventListener('click',()=>{
        const focused=document.activeElement===key;
        scrub(key===$('prev')?-1:1);
        if(focused && key.disabled)monitorPanel.focus({preventScroll:true});
    });
}
monitorPanel.addEventListener('keydown',event=>{
    if(event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey)return;
    // Leave all native range, select and other input shortcuts intact.
    if(event.target!==monitorPanel && (!event.target.matches('button') || event.target.closest('.controller,#options-open,#clear')))return;
    const action=({'ArrowLeft':'prev',',':'prev','ArrowRight':'next','.':'next'})[event.key] ||
        (review && monitorPanel.dataset.view && ({'[':'gap-prev',']':'gap-next'})[event.key]);
    const key=action && $(action);
    if(!key)return;
    event.preventDefault();
    // Use the same capture-phase pause as a click, even during playback.
    if(!event.repeat && !key.disabled)key.click();
});
function cueGap(back){
    if(!review?.gaps.length)return;
    player.stop();
    const pos=$('review-timeline').valueAsNumber-1;
    const {gaps}=review;
    const target=back ? gaps.findLast(i=>i<pos)??gaps.at(-1) : gaps.find(i=>i>pos)??gaps[0];
    reviewVisit(target);
}
$('gap-prev').onclick=()=>cueGap(true);
$('gap-next').onclick=()=>cueGap(false);
$('jump').addEventListener('click', () => {
    if (!result?.pairs.length || !result.gaps.length) return;
    if(review)return cueGap(false);
    const next = result.gaps.find(g => g.pos >= Number($('timeline').value)) || result.gaps[0];
    visit(next.pos);
    display('details', $('details').textContent + ' · Adjacent gap ' + next.label);
});
$('clear').addEventListener('click', ()=>{
    if (tapeSet.items().length && !confirm('Clear both decks and all '+tapeSet.items().length+
        ' working tape entries? Unsaved copies will be lost. Saved tapes and original files stay unchanged.')) return;
    pinnedReview=null;
    clear();
});
$('download').addEventListener('click', download);
$('inspect').addEventListener('click', () => run(false,true));
$('inspect-both').addEventListener('click', () => run(false,true));
for (const side of sides) $('inspect-'+side).addEventListener('click',()=>run(false,side));
$('repeat-compare').onclick=()=>$('compare').click();
function saveSignals() {
    if (result) saveRows(signals.exportRows(result),'videobench-signals.csv');
}
$('save-signals').addEventListener('click', saveSignals);
$('compare').addEventListener('click', () => run(false));
// The local MP4 reels follow the same comparison, audio, VMAF, encoder and
// recipe paths as chosen files. Only the quick card uses generated samples.
// Use literal, lazy imports. A standalone master and the reference for the
// same pair must always use the same module, including on the Mac.
const reelMasters = {
    'hardcuts-master':()=>import('./demo-hardcuts-master.js'),
    'cutburst-master':()=>import('./demo-cutburst-master.js'),
    'dissolve-master':()=>import('./demo-dissolve-master.js'),
    'dipblack-master':()=>import('./demo-dipblack-master.js'),
    'spotlight-master':()=>import('./demo-spotlight-master.js'),
    'pillar-master':()=>import('./demo-pillar-master.js'),
    'letterbox-master':()=>import('./demo-letterbox-master.js'),
    'chroma-master':()=>import('./demo-chroma-master.js'),
    'highlights-master':()=>import('./demo-highlights-master.js'),
    'finegrid-master':()=>import('./demo-finegrid-master.js'),
    'pan-master':()=>import('./demo-pan-master.js'),
    'beacon-master':()=>import('./demo-beacon-master.js'),
    'audiosides-master':()=>import('./demo-audiosides-master.js'),
    'dropout-master':()=>import('./demo-dropout-master.js'),
    'levelstep-master':()=>import('./demo-levelstep-master.js'),
    'estuary-master':()=>import('./demo-estuary-master.js'),
    'nightdrive-master':()=>import('./demo-nightdrive-master.js'),
    'express-master':()=>import('./demo-express-master.js'),
    'lanterns-master':()=>import('./demo-lanterns-master.js'),
    'orbit-master':()=>import('./demo-orbit-master.js'),
    'pulse-master':()=>import('./demo-pulse-master.js'),
    master:()=>import('./demo-master.js'),
    'lineart-master':()=>import('./demo-lineart-master.js'),
    'shadows-master':()=>import('./demo-shadows-master.js'),
    'crawl-master':()=>import('./demo-crawl-master.js'),
    'river-master':()=>import('./demo-river-master.js'),
    'avocets-master':()=>import('./demo-avocets-master.js')
};
const studioSource='Ensomnia Labs · Generated pictures and 48 kHz stereo test tones. Left 440 Hz, right 880 Hz. B keeps A’s audio.';
const reelSource='Ensomnia Labs · Original test card and animation with two NASA orbital time lapses. Soundtrack generated with Sound.';
const diagnosticSource='Ensomnia Labs · Generated graphics and stereo markers. Left 440 Hz, right 880 Hz. The picture shows the reference timing.';
const reels = {
    hardcuts:{group:'scenes',master:'hardcuts-master',load:()=>import('./demo-hardcuts.js'),
        image:new URL('./signal-hardcuts.webp',import.meta.url),size:'217 kB',source:diagnosticSource,
        hint:"Three shots. Look for changes at 1 and 3 seconds.",
        recipe:"Open Graphs → Range & limits → Analysis range. Select each scene to see the readings on either side of the edit."},
    cutburst:{group:'scenes',master:'cutburst-master',load:()=>import('./demo-cutburst.js'),
        image:new URL('./signal-cutburst.webp',import.meta.url),size:'216 kB',source:diagnosticSource,
        hint:"Four shots alternate every second. B uses heavier compression.",
        recipe:"Compare the scene boundaries at 1, 2 and 3 seconds with the peaks in picture change."},
    dissolve:{group:'scenes',master:'dissolve-master',load:()=>import('./demo-dissolve.js'),
        image:new URL('./signal-dissolve.webp',import.meta.url),size:'346 kB',source:diagnosticSource,
        hint:"The sunset blends into its reflection from 1.5 to 2.5 seconds.",
        recipe:"Scrub through the middle. Look for a gradual change across several readings rather than one abrupt cut."},
    dipblack:{group:'scenes',master:'dipblack-master',load:()=>import('./demo-dipblack.js'),
        image:new URL('./signal-dipblack.webp',import.meta.url),size:'233 kB',source:diagnosticSource,
        hint:"The picture fades to black, holds, then fades up into a new shot.",
        recipe:"Watch the luma trace fall and rise. The frame at 2 seconds is black, while the audio continues."},
    spotlight:{group:'scenes',master:'spotlight-master',load:()=>import('./demo-spotlight.js'),
        image:new URL('./signal-spotlight.webp',import.meta.url),size:'225 kB',source:diagnosticSource,
        hint:"One light pulse at 2 seconds lasts three frames.",
        recipe:"Compare the pulse with Hard cuts. On each side the same shot continues. Sampling can miss a short pulse."},
    pillar:{group:'picture',master:'pillar-master',load:()=>import('./demo-pillar.js'),
        image:new URL('./signal-pillar.webp',import.meta.url),size:'223 kB',source:diagnosticSource,
        hint:"A narrow picture sits between black side bars. B crops 5% from each edge before scaling.",
        recipe:"Check the outer border and the circular target. Cropping should change framing without turning a circle into an oval."},
    letterbox:{group:'picture',master:'letterbox-master',load:()=>import('./demo-letterbox.js'),
        image:new URL('./signal-letterbox.webp',import.meta.url),size:'314 kB',source:diagnosticSource,
        hint:"A wide picture sits between top and bottom bars. B crops 5% from each edge.",
        recipe:"Compare the bar height and the target with the portrait tape. Both videos have square pixels."},
    chroma:{group:'picture',master:'chroma-master',load:()=>import('./demo-chroma.js'),
        image:new URL('./signal-chroma.webp',import.meta.url),size:'437 kB',source:diagnosticSource,
        hint:"Moving bands narrow from 16 pixels to one. B uses heavier compression.",
        recipe:"Check which colored stripes merge first, then compare the black and white row."},
    highlights:{group:'picture',master:'highlights-master',load:()=>import('./demo-highlights.js'),
        image:new URL('./signal-highlights.webp',import.meta.url),size:'166 kB',source:diagnosticSource,
        hint:"A has sixteen bright steps. B caps the top five at the same white.",
        recipe:"Look for the missing steps on B in Scopes. The moving pointer marks position, not level."},
    finegrid:{group:'picture',master:'finegrid-master',load:()=>import('./demo-finegrid.js'),
        image:new URL('./signal-finegrid.webp',import.meta.url),size:'306 kB',source:diagnosticSource,
        hint:"B goes through 320×180 and back to 640×360.",
        recipe:"Look at horizontal and vertical lines. Compare detail at the same output size."},
    pan:{group:'timing',master:'pan-master',load:()=>import('./demo-pan.js'),
        image:new URL('./signal-pan.webp',import.meta.url),size:'259 kB',source:diagnosticSource,
        hint:"A moves every frame. B changes position ten times per second in a 30 fps file.",
        recipe:"Step through the moving pointer. Each position in B lasts three frames even though the file reports 30 fps."},
    beacon:{group:'audio',master:'beacon-master',load:()=>import('./demo-beacon.js'),
        image:new URL('./signal-beacon.webp',import.meta.url),size:'177 kB',source:diagnosticSource,
        hint:"Two circles light up half a second into each second. B delays the tone by 100 ms.",
        recipe:"On Audio, compare the first onset at 0.5 s on A with 0.6 s on B. The picture marks the intended time."},
    audiosides:{group:'audio',master:'audiosides-master',load:()=>import('./demo-audiosides.js'),
        image:new URL('./signal-audiosides.webp',import.meta.url),size:'233 kB',source:diagnosticSource,
        hint:"A alternates left and right each second. B loses the right channel.",
        recipe:"Read both meters. During the second and fourth seconds the right target lights up but B has no tone."},
    dropout:{group:'audio',master:'dropout-master',load:()=>import('./demo-dropout.js'),
        image:new URL('./signal-dropout.webp',import.meta.url),size:'279 kB',source:diagnosticSource,
        hint:"B loses both channels between 1.5 and 2 seconds. The picture continues.",
        recipe:"Check the level history on B. A stays steady. Distinguish a quiet interval from the end of a track."},
    levelstep:{group:'audio',master:'levelstep-master',load:()=>import('./demo-levelstep.js'),
        image:new URL('./signal-levelstep.webp',import.meta.url),size:'263 kB',source:diagnosticSource,
        hint:"The tone on A drops about 6 dB every second. B stays level.",
        recipe:"Compare the four plateaus on A with B. Measure near the middle of each second to avoid transition edges."},
    compressed:{group:'picture',load:()=>import('./demo-compressed.js'),size:'8.0 MB',
        hint:'B uses heavy compression. Inspect the wipe or try another bitrate in Encode.',
        recipe:'Compare fine lines on the train. Encode the master twice at different bitrates and check the same frame.'},
    gap:{group:'timing',load:()=>import('./demo-gap.js'),size:'9.4 MB',
        hint:'B omits six pictures at 4 seconds. Use Gaps to inspect the edit.',
        recipe:'Step past 00:00:03:23. Look for the jump to 00:00:04:06 on B and check where the decks align again.'},
    sync:{group:'timing',load:()=>import('./demo-sync.js'),size:'9.4 MB',
        hint:'B delays the audio by 200 ms. Open A/V sync after audio measurement.',
        recipe:'Listen for the first click on each tape and compare the sound offset with the picture offset.'},
    scale:{group:'picture',load:()=>import('./demo-scale.js'),size:'8.3 MB',
        hint:'B is a 360p copy. Compare fine detail after scaling.',
        recipe:'Drag the wipe across the resolution targets. Look for the point where lines merge on B.'},
    card:{group:'timing',source:'Ensomnia Labs · Local test card and oscillator.',
        hint:'Three-second moving test card with a missing sample. Preview and tones only. Choose a movie reel to keep a source.',
        recipe:'Step through the missing sample with Gaps on, then play only the confirmed pairs.'},
    estuary:{group:'timing',master:'estuary-master',load:()=>import('./demo-estuary.js'),
        image:new URL('./signal-estuary.webp',import.meta.url),size:'944 kB',rate:'30 → 15',silent:true,
        source:'U.S. Geological Survey · Green River and American avocets. U.S. public domain excerpts by Fort Collins Science Center and Peter Pearsal.',
        hint:'Both tapes cut from the river to the birds at 2 s. B keeps every other picture and runs at half the frame rate.',
        recipe:'Step across the cut. The first bird picture should appear at 2.000 s on both tapes. Compare 120 pictures on A with 60 on B.'},
    nightdrive:{group:'picture',master:'nightdrive-master',load:()=>import('./demo-nightdrive.js'),
        image:new URL('./signal-nightdrive.webp',import.meta.url),source:studioSource,size:'655 kB',
        hint:'B uses strong compression. Watch the fast lane markings and faint lights against the dark road.',
        recipe:'Pause at 2 s. Move the wipe across the posts and shadows. Try a lower bitrate and compare the same picture. Both tapes contain 120 pictures.'},
    express:{group:'timing',master:'express-master',load:()=>import('./demo-express.js'),
        image:new URL('./signal-express.webp',import.meta.url),source:studioSource,size:'820 kB',rate:'24 → 30',
        hint:'B repeats 24 pictures over four seconds. Watch the train windows as you step through the conversion.',
        recipe:'Open Cadence and choose Review repeats. Compare the 96 source pictures with 120 on B. A reused picture is not a lost frame.'},
    lanterns:{group:'picture',master:'lanterns-master',load:()=>import('./demo-lanterns.js'),
        image:new URL('./signal-lanterns.webp',import.meta.url),source:studioSource,size:'481 kB',
        hint:'B darkens the sky and clips the deepest shadows. The same 120 pictures appear in the same order.',
        recipe:'Check the waveform floor in Scopes. Move the wipe over the rooftops. Check for lost detail even if the frames match.'},
    orbit:{group:'timing',master:'orbit-master',load:()=>import('./demo-orbit.js'),
        image:new URL('./signal-orbit.webp',import.meta.url),source:studioSource,size:'434 kB',
        hint:'At 2 s, B holds one picture for 12 extra frames. Both audio tracks continue.',
        recipe:'Step through 2.000–2.400 s. Watch the moons stop on B, then jump back into sync. Check the sound during the hold.'},
    pulse:{group:'timing',master:'pulse-master',load:()=>import('./demo-pulse.js'),
        image:new URL('./signal-pulse.webp',import.meta.url),size:'360 kB',
        source:'Ensomnia Labs · Generated stereo tones and channel lights. The two video tracks are identical.',
        hint:'A alternates left and right every second. B swaps the channels. Start at low volume.',
        recipe:'In Audio, compare the channel traces at the first L light. The 440 Hz tone moves from left on A to right on B. The 880 Hz tone moves the opposite way.'},
    lineart:{group:'picture',master:'lineart-master',load:()=>import('./demo-lineart.js'),
        image:new URL('./signal-lineart.webp',import.meta.url),source:studioSource,size:'297 kB',
        hint:'Follow the diagonal stripes on the moving sail. Look for broken lines and flicker on B.',
        recipe:'Encode master at two bitrates, then pause and step through the sail crossing the waves.'},
    shadows:{group:'picture',master:'shadows-master',load:()=>import('./demo-shadows.js'),
        image:new URL('./signal-shadows.webp',import.meta.url),source:studioSource,size:'288 kB',
        hint:'Compare the dark sky and water. Watch for bands and disappearing stars on B.',
        recipe:'Encode a smaller copy and a higher bitrate copy. Use Scopes to see where the shadow tones bunch together.'},
    crawl:{group:'picture',master:'crawl-master',load:()=>import('./demo-crawl.js'),
        image:new URL('./signal-crawl.webp',import.meta.url),source:studioSource,size:'290 kB',
        hint:'Read the smallest moving letters. Check thin strokes and the edges of the bright ticker.',
        recipe:'Encode the master at a lower bitrate. Play at half speed and use the wipe to check whether letter edges stay sharp.'},
    river:{group:'picture',master:'river-master',load:()=>import('./demo-river.js'),
        image:new URL('./signal-river.webp',import.meta.url),size:'687 kB',silent:true,
        source:'U.S. Geological Survey · Fort Collins Science Center. Green River, Ouray National Wildlife Refuge. U.S. public domain excerpt.',
        hint:'Compare the moving riverbank and fine vegetation. Check whether texture holds together as the camera advances.',
        recipe:'Encode two bitrates and compare the shoreline. Both tapes contain the same 120 pictures in order. Check how many the matcher can verify as the river changes slowly.'},
    avocets:{group:'picture',master:'avocets-master',load:()=>import('./demo-avocets.js'),
        image:new URL('./signal-avocets.webp',import.meta.url),size:'1.05 MB',silent:true,
        source:'Peter Pearsal, U.S. Geological Survey · American avocets at Ash Meadows. Cropped U.S. public domain excerpt.',
        hint:'Watch the water around the birds. Look for lost feather detail and blocks in the ripples on B.',
        recipe:'Compare the water and the edges of the birds in the wipe. Try a higher bitrate at the same frame size.'},
    captions:{group:'ts',source:'Ensomnia Labs · Generated caption and teletext tests with known offsets and interruptions.',
        recipe:'Start with the flash reel. Compare the 500 ms delay on CC1 and 708 service 1. Try damaged 708 or teletext to check recovery.'},
    spts:{group:'ts',source:reelSource,recipe:'Open MPEG-TS and compare the clock spacing with the audio and video PID rates for program 101.'},
    mpts:{group:'ts',source:reelSource,recipe:'Try both programs on A. Check how the selected video changes while the multiplex rates cover the whole stream.'}
};
// Extra web reels have small, release-pinned descriptions in the page.
// The regular offline library and the native file grants are independent.
const hostedTapes=new Map();
function addWebReels() {
    const data=$('test-tapes-data');
    if (desktop || !data || !isSecureContext || !/^https?:$/.test(location.protocol)) return;
    const groups=['picture','audio','timing','scenes','ts'];
    const options=document.createElement('optgroup');
    options.label='More test tapes';
    let items;
    try {items=JSON.parse(data.textContent);} catch {return;}
    if (!Array.isArray(items)) return;
    for (const item of items) {
        if (!item || typeof item.id!=='string' || !/^[a-z][a-z0-9-]{1,45}$/.test(item.id) || item.id in reels ||
            item.id in reelMasters || ['alpine','current'].includes(item.id) ||
            !groups.includes(item.group) || ![item.title,item.hint,item.recipe,item.source,item.format]
                .every(s=>typeof s==='string' && s.trim())) continue;
        const media=item.media,ts=item.group==='ts';
        if (!Array.isArray(media) || !(media.length===1 || (!ts && media.length===2)) ||
            !media.every(m=>m && typeof m.sha256==='string' && /^[0-9a-f]{64}$/.test(m.sha256) && Number.isSafeInteger(m.bytes) && m.bytes>0)) continue;
        const bytes=media.reduce((sum,m)=>sum+m.bytes,0);
        const image=/^[0-9a-f]{64}$/.test(item.poster)?
            new URL('/lab/videobench/test-tapes/'+item.poster+'.webp',location.origin):null;
        const reel={...item,image,size:(bytes/1048576).toFixed(2)+' MiB of media',single:media.length===1,ts};
        hostedTapes.set(item.id,reel);
        reels[item.id]=reel;
        options.append(new Option(item.title,item.id));
    }
    if (options.children.length) $('demo-kind').append(options);
}
addWebReels();

async function hostedFile(reel,index,signal) {
    const m=reel.media[index],ext=reel.ts?'ts':'mp4';
    // Use the same lazy data-module path as bundled examples. Neither web
    // player allows fetch connections. Never import an arbitrary manifest URL.
    check(signal);
    const {default:text}=await import('/lab/videobench/test-tapes/'+m.sha256+'.js');
    check(signal);
    if (typeof text!=='string' || text.length!==4*Math.ceil(m.bytes/3)) throw Error();
    const data=Uint8Array.fromBase64?Uint8Array.fromBase64(text):Uint8Array.from(atob(text),c=>c.charCodeAt(0));
    if (data.length!==m.bytes) throw Error();
    const digest=await crypto.subtle.digest('SHA-256',data);
    check(signal);
    if (Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')!==m.sha256) throw Error();
    const suffix=reel.single?'':index?'-B':'-A';
    return new File([data],'VideoBench-'+reel.id+suffix+'.'+ext,{type:reel.ts?'video/mp2t':'video/mp4',lastModified:0});
}
const masterFor=kind=>reels[kind].master || 'master';
const signalFilters=$('signal-filters');
function filterSignals(group) {
    for (const button of signalFilters.children)
        button.setAttribute('aria-pressed',String(button.value===group));
    for (const tile of $('signal-grid').children)
        tile.hidden=group!=='all' && reels[tile.value].group!==group;
}
for (const button of signalFilters.children) button.onclick=()=>{
    const select=$('demo-kind'), group=button.value;
    filterSignals(group);
    if (group!=='all' && reels[select.value].group!==group) {
        select.value=[...select.options].find(o=>reels[o.value].group===group).value;
        demoHint();
    }
};
// A single contact sheet avoids loading six video files just to browse the tapes.
function showSignalGrid() {
    const grid=$('signal-grid'), select=$('demo-kind');
    if (grid.childElementCount) return;
    grid.addEventListener('keydown',event=>{
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const visible=[...grid.children].filter(tile=>!tile.hidden);
        const i=visible.indexOf(event.target);
        if (i<0) return;
        // The shelf wraps differently on phones and when a category is filtered.
        const columns=visible.filter(tile=>tile.offsetTop===visible[0].offsetTop).length;
        const next={Home:0,End:visible.length-1,ArrowLeft:i-1,ArrowRight:i+1,
            ArrowUp:i-columns,ArrowDown:i+columns}[event.key];
        if (!Number.isInteger(next)) return;
        event.preventDefault();
        visible[next]?.focus();
    });
    const screens=new Map();
    for (const option of select.options) {
        const tile=document.createElement('button'), screen=document.createElement('canvas');
        screen.width=224;
        screen.height=126;
        screen.setAttribute('aria-hidden','true');
        tile.type='button';
        tile.value=option.value;
        tile.setAttribute('aria-pressed',String(option.selected));
        tile.append(screen,document.createTextNode(option.text));
        tile.onclick=event=>{
            select.value=tile.value;
            select.dispatchEvent(new Event('change'));
            if (event.detail===0) {
                // Keyboard selection brings the action into reach without starting it.
                ($('demo-run').hidden ? $('demo-'+tile.value) : $('demo-run')).focus();
                return;
            }
            // On a small display the actions can be above the visible shelf.
            const dialog=$('tape-window');
            if (dialog.scrollTop>0) {
                select.focus({preventScroll:true});
                dialog.scrollTop=0;
            }
        };
        grid.append(tile);
        screens.set(tile.value,screen);
        const image=reels[option.value].image;
        if (!image && hostedTapes.has(option.value)) screen.hidden=true;
        if (image) {
            const still=new Image();
            still.onload=()=>{
                screen.getContext('2d').drawImage(still,0,0,screen.width,screen.height);
                screen.dataset.ready='true';
            };
            still.onerror=()=>{screen.hidden=true;};
            still.src=image.href;
        }
    }
    const card=new Image();
    card.onload=()=>{
        const screen=screens.get('card'), ctx=screen.getContext('2d');
        ctx.scale(screen.width/320,screen.height/180);
        drawTestCard(ctx,card,18);
        screen.dataset.ready='true';
    };
    card.onerror=()=>{screens.get('card').hidden=true;};
    card.src=new URL('./lab-card.webp',import.meta.url).href;
    const flash=new Image(), screen=screens.get('captions');
    flash.onload=()=>{
        const ctx=screen.getContext('2d');
        ctx.drawImage(flash,0,0);
        ctx.fillStyle='#070b10';
        ctx.fillRect(12,91,120,24);
        ctx.fillStyle='white';
        ctx.font='bold 16px monospace';
        ctx.fillText('FIRST FLASH',19,108);
        screen.dataset.ready='true';
    };
    flash.onerror=()=>{screen.hidden=true;};
    flash.src=new URL('./caption-flash.webp',import.meta.url).href;
    const sheet=new Blob([Uint8Array.from(atob(signalSheet()),c=>c.charCodeAt(0))],{type:'image/webp'});
    const order=['compressed','gap','sync','scale','spts','mpts'];
    createImageBitmap(sheet).then(bitmap=>{
        try {
            order.forEach((name,i)=>{
                const screen=screens.get(name), {width:w,height:h}=screen;
                screen.getContext('2d').drawImage(bitmap,(i%3)*w,Math.floor(i/3)*h,w,h,0,0,w,h);
                screen.dataset.ready='true';
            });
        } finally { bitmap.close(); }
    }).catch(()=>{for (const name of order) screens.get(name).hidden=true;});
}

function demoHint() {
    const kind=$('demo-kind').value, reel=reels[kind];
    const group=signalFilters.querySelector('[aria-pressed=true]').value;
    if (group!=='all' && group!==reel.group) filterSignals('all');
    display('signal-recipe',reel.recipe);
    display('signal-origin',reel.source || reelSource);
    for (const tile of $('signal-grid').children)
        tile.setAttribute('aria-pressed',String(tile.value===kind));
    const ts=kind==='spts' || kind==='mpts', captions=kind==='captions';
    const hosted=hostedTapes.get(kind);
    const movie=!ts && !captions && kind!=='card' && !hosted?.single;
    show('demo-overview',movie || !!hosted);
    if (hosted) display('demo-overview',reel.format+' · '+reel.size+(reel.single?'':' per pair')+' · Downloads on request');
    else if (movie) display('demo-overview',reel.master ?
        '4 s · 640×360 · '+(reel.rate || '30')+' fps · H.264 '+(reel.silent?'video only':'+ AAC stereo')+' · '+reel.size+' MP4 pair' :
        '10 s · 720p master · 24 fps · H.264 + AAC · '+reel.size+' MP4 pair');
    show('demo-encodes',movie);
    show('demo-run',!ts);
    display('demo-run',hosted?.single?'Load in A':captions?'A + B · 500 ms delay':'Run reel');
    if (ts || hosted?.single) display('demo-ts-b',ts?'Load '+kind.toUpperCase()+' in B':'Load in B');
    show('demo-ts-b',ts || !!hosted?.single);
    for (const id of ['demo-clean-pages','demo-caption-mpts','save-caption-mpts']) show(id,captions);
    show('ts-choices',ts || captions || !!hosted?.single);
    show('demo-damaged',captions);
    show('demo-teletext',captions);
    show('feed-test',ts);
    if (ts) describeFeed();
    for (const k of ['spts','mpts']) {
        show('demo-'+k,kind===k);
        show('save-'+k,kind===k || (k==='spts' && !!hosted?.ts));
    }
    display('broadcast-status','');
    display('demo-hint',hosted ? reel.hint : captions ? 'Compare A and B on CC1 and 708 S1. In the delay test B starts half a second later. '+
        (desktop?'Caption and packet review only.':'Choose On picture → A + B in MPEG-TS → Captions to follow both during playback.') :
        ts ? (kind==='spts'?'425 kB':'800 kB')+' · 5 s · 640×360 · 24 fps · H.264 + AAC. '+
        (kind==='spts'?'Program 101 loads automatically.':'Choose program 101 or 202 after loading.') :
        reel.hint+(movie?(reel.silent?' VMAF runs':' Audio and VMAF run')+' unless switched off.':''));
    $('demo-copy').title='Load '+$('demo-kind').selectedOptions[0].text+' in A for a new encode';
}
// Only the loopback player with a receiver may open a test socket. Static
// hosts offer the same five-second test source as a standalone sender.
const localSignal=!desktop && location.protocol==='http:' &&
    ['localhost','127.0.0.1'].includes(location.hostname) &&
    document.querySelector('meta[name="videobench-signal"]')?.content==='1';
function feedPlan() {
    const signal=$('demo-kind').value, format=$('feed-format').value;
    const multicast=format.endsWith('multicast'), mode=format.startsWith('rtp')?'rtp':'udp';
    return {signal,mode,multicast};
}
function describeFeed() {
    const {signal,mode,multicast}=feedPlan();
    const address=multicast?'239.255.41.17':'127.0.0.1';
    const name=mode.toUpperCase()+(multicast?' multicast':'');
    show('feed-run',localSignal);
    display('feed-note',localSignal?
        'Send '+signal.toUpperCase()+' over '+name+' on this server only. Record 5 seconds into A and view packet timing. B stays loaded.':
        desktop?'Open Tuner (⌘L). For one '+name+' feed, select '+signal.toUpperCase()+' and choose Send & capture. To compare two local signals, choose Test A and B, then Compare captures.':
        'This page cannot open UDP sockets. Use the local container for one-click capture or run this sender on your computer.');
    $('feed-manual').open=!desktop && !localSignal;
    display('feed-how','Start a '+name+' receiver on '+address+':5000'+(multicast?' with interface 127.0.0.1':'')+
        '. Save the sender and run it from Downloads with Python 3. The tape is included.');
    display('feed-cmd','python3 VideoBench-'+signal+'-'+$('feed-format').value+'.py');
    display('feed-network',multicast?'Default is local only. For your LAN, add --interface followed by your local IPv4 address. Use --group and --port to change the destination. TTL is one on the LAN.':'Stays on this device. Add --port followed by the receiver port to change it.');
    display('feed-result','');
}
$('feed-format').onchange=describeFeed;
// Never interpolate user input or a filename into executable code. This
// portable sender needs no packages. Only the two public TS reels qualify.
function signalSender({mode,multicast},data) {
    if (typeof data!=='string' || data.length>1200000 || !/^[a-zA-Z0-9+/]+=*$/.test(data))
        throw Error();
    return `#!/usr/bin/env python3
# VideoBench · one bundled 5-second test signal. Python 3.8+. No file access.
import argparse, base64, ipaddress, secrets, socket, struct, time

multi, rtp = ${multicast?'True':'False'}, ${mode==='rtp'?'True':'False'}
parser = argparse.ArgumentParser(description="Send one VideoBench test reel")
parser.add_argument("--port", type=int, default=5000)
if multi:
    parser.add_argument("--interface", type=ipaddress.IPv4Address, default="127.0.0.1")
    parser.add_argument("--group", type=ipaddress.IPv4Address, default="239.255.41.17")
args = parser.parse_args()
if not 1024 <= args.port <= 65535:
    parser.error("Choose port 1024 to 65535.")
local, host = "127.0.0.1", "127.0.0.1"
if multi:
    if args.group not in ipaddress.IPv4Network("239.0.0.0/8"):
        parser.error("Choose an administratively scoped group (239.x.x.x).")
    if args.interface.is_multicast or args.interface.is_unspecified or args.interface.is_reserved:
        parser.error("Choose a local IPv4 interface.")
    local, host = str(args.interface), str(args.group)
media = base64.b64decode("${data}", validate=True)
size = 7 * 188
count = (len(media) + size - 1) // size
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
    sock.bind((local, 0))
    sock.settimeout(0.25)
    if multi:
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(local))
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 0 if args.interface.is_loopback else 1)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
    print("Sending", "RTP" if rtp else "UDP", "to", host, args.port, "from", sock.getsockname())
    seq, clock, ssrc = secrets.randbits(16), secrets.randbits(32), secrets.randbits(32)
    start = time.monotonic()
    for i in range(count):
        delay = start + i * 5 / count - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        if time.monotonic() > start + 5.1:
            raise SystemExit("Timing interrupted. Start a fresh test.")
        chunk = media[i * size:(i + 1) * size]
        if rtp:
            chunk = struct.pack("!BBHII", 128, 33, (seq+i)&65535, (clock+i*450000//count)&0xffffffff, ssrc) + chunk
        sock.sendto(chunk, (host, args.port))
    print("Sent", count, "datagrams containing", len(media)//188, "TS packets.")
`;
}

$('demo-kind').addEventListener('change',demoHint);
demoHint();
// The original TS feeds the packet meter and download. On Mac the native
// reader grants the chosen picture separately, just like opening a local TS.
const broadcastReels = new WeakSet();
async function broadcastFile(kind,download) {
    const native=desktop && !download;
    const [payload]=native ? await nativeRequest(new AbortController().signal,{op:'demoSource',kind}) :
        [kind==='spts' ? await import('./demo-spts.js') : await import('./demo-mpts.js')];
    const text=native ? payload.base64 : payload.default;
    if (!text || text.length>16*1024**2) throw Error();
    const bytes=Uint8Array.fromBase64 ? Uint8Array.fromBase64(text) : Uint8Array.from(atob(text),c=>c.charCodeAt(0));
    if (native) {
        if (!payload.name || String.fromCharCode(...bytes.subarray(4,8))!=='ftyp') throw Error();
        return new File([bytes],payload.name,{type:'video/mp4',lastModified:payload.modified});
    }
    if (bytes.length%188 || bytes[0]!==0x47 || bytes[188]!==0x47) throw Error();
    return new File([bytes],'VideoBench-'+kind+'.ts',{type:'video/mp2t',lastModified:0});
}
async function loadReel(kind,signal,single=false,copy=false) {
    const hosted=hostedTapes.get(kind);
    if (hosted) {
        const indexes=single?[copy?1:0]:[0,1];
        const result=await Promise.all(indexes.map(i=>hostedFile(hosted,i,signal)));
        result.forEach((file,i)=>reelFiles.set(file,kind+(indexes[i]?'-B':'-A')));
        return result;
    }
    // A Mac grant must come from the built-in reel, never an arbitrary path
    // supplied by the page. The native window owns the temporary files.
    const keys=single?[kind]:[masterFor(kind),kind];
    const modules=desktop ? await nativeRequest(signal,{op:single?'demoSource':'demoReel',kind}) :
        await Promise.all(keys.map(key=>reelMasters[key]?.() ?? reels[key].load()));
    check(signal);
    return keys.map((key,i)=>{
        const payload=modules[i], text=desktop?payload.base64:payload.default;
        if (typeof text!=='string' || !text.length || text.length>64*1024**2) throw Error();
        const bytes=Uint8Array.fromBase64 ? Uint8Array.fromBase64(text) : Uint8Array.from(atob(text),c=>c.charCodeAt(0));
        if (bytes.length<12 || String.fromCharCode(...bytes.subarray(4,8))!=='ftyp') throw Error();
        const file=new File([bytes],'VideoBench-'+key+'.mp4',{type:'video/mp4',lastModified:desktop?payload.modified:0});
        reelFiles.set(file,key);
        return file;
    });
}
async function startDemo(kind,encode=false,copy=false) {
    if (task || (encode && kind==='card')) return;
    if (sides.some(k=>packetOnly[k] || (files[k] && !reelFiles.has(localFiles[k]))) &&
        !confirm('Replace the current decks and report with the demo? Save any new encodes first. Your original files stay unchanged.')) return;
    if ($('tape-window').open) $('tape-window').close();
    if (kind==='card') return run(true);
    const controller=new AbortController();
    task={controller,demo:true};
    player.stop();
    sync();
    status('Opening the demo reel…');
    let pair;
    try {
        pair=await loadReel(kind,controller.signal,encode,copy);
        check(controller.signal);
    } catch {
        const cancelled=controller.signal.aborted;
        controller.abort();
        status(cancelled?'Demo cancelled.':hostedTapes.has(kind)?'Could not download and verify this pair. Both decks are unchanged. Retry in Test Tapes.':'Could not open the demo movies. Reload the player or choose Quick test card.',true);
        return;
    } finally {
        task=null;
        if (!pair || controller.signal.aborted) sync();
    }
    // Commit only when both sources opened. A failure must preserve the decks.
    tsReport.clear();
    showTransportSummary();
    clearVariants();
    ratings.clear();
    setAnalysisLength();
    for (const [i,side] of sides.entries()) {
        deckId[side]=++selectionId;
        choose(side,pair[i] || null);
    }
    if (encode) {
        reset('Demo source in A','Choose a preset or plan an encoding recipe.');
        sync();
        $('encoder-open').click();
        status('Demo ready in A. Encode a copy to load B.');
        return;
    }
    return run(false);
}
$('stop').addEventListener('click', () => {
    interruptedPreview=null;
    if (task) {
        delete task.retryVisible;
        task.controller.abort();
    }
});
function foregroundPreview() {
    if (document.hidden) return;
    task?.continueReader?.();
    resumeInterruptedPreview();
}
window.addEventListener('focus',foregroundPreview);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return foregroundPreview();
    if (!desktop && task && !task.demo && !task.background && !task.controller.signal.aborted) {
        task.scoreOnHide=task.comparing && queueVmaf.checked && !queueVmaf.disabled && programScoringDefault();
        if (task.openingMovie && task.sameInput?.()) task.retryVisible=task.sameInput;
        if (task.automatic && task.analysis && task.sameInput?.()) {
            if (task.monitor?.reviewReady || (!task.scoreOnHide && task.holdReader?.())) return;
            task.retryVisible=task.sameInput;
        }
        task.controller.abort(new ClipError(task.scoreOnHide ?
            'Preview stopped while hidden. Full-file VMAF can continue independently.' :
            'Comparison stopped while the tab was hidden. Keep the tab visible and retry.'));
    }
});
let unloadingPlayer=false;
window.addEventListener('pageshow',()=>{
    if (!unloadingPlayer) return;
    unloadingPlayer=false;
    deliveryEditor?.sync();
});
window.addEventListener('pagehide', () => {
    unloadingPlayer=true;
    deliveryEditor?.stopInspections();
    cancelPreviewStart();
    if (task?.next) task.next.length=0;
    if (task) delete task.retryVisible;
    task?.controller.abort();
    clear();
});
// The native File menu owns every folder choice. The shared player provides
// only the current cues and preview, and receives ordinary picker Files.
// Compact summaries survive reopening without inventing a decoded session.
// Preview images and plots still require a live comparison.
function coverageLine(data) {
    const count=data.pairs.length, totals=data.samples ?? data.timesUs.map(clock=>clock.length);
    return count+' pairs · A '+(totals[0]-count)+' of '+totals[0]+' unpaired · B '+
        (totals[1]-count)+' of '+totals[1]+' unpaired';
}
function pairSummary() {
    if (!encodePair) return [];
    return variants.map((item,i)=>{
        const v=desktop?encodePair.recipe.variants[i]:encodePair.tracks[i];
        const rate=desktop?v.bitrate_kbps:v.targetKbps;
        const data=desktop?item.outcome?.preview:item.outcome;
        const caution=data && (data.seek || data.skipped.some(Boolean) || data.partial.some(Boolean));
        return 'B'+(i+1)+(i===activeVariant?' selected':'')+' · '+(rate?rate+' kb/s target':'CRF '+v.crf)+
            ' · '+item.file.size.toLocaleString()+' bytes · '+(data?coverageLine(data):'No saved comparison')+
            (caution?' · Check capture warnings':'')+
            (item.stale?' · Settings changed. Compare again.':item.archived?' · '+measurementLine(item.archived):'');
    });
}
function updatePairSummary() {
    const pair=encodePair && variants.length===2 && localFiles.a && localFiles.b===variants[activeVariant]?.file ?
        variants.map((item,i)=>{
            const v=desktop?encodePair.recipe.variants[i]:encodePair.tracks[i];
            const rate=desktop?v.bitrate_kbps:v.targetKbps;
            return {file:item.file,outcome:item.outcome,elapsedMs:desktop?item.elapsedMs:v.elapsedMs,
                setting:rate?rate+' kb/s target':'CRF '+v.crf};
        }):null;
    blind.update(pair,!!task);
    delivery.update(pair,!!task);
    const row=$('report-run');
    row.hidden=!encodePair;
    if (!encodePair) {row.replaceChildren();return;}
    const lines=pairSummary();
    row.replaceChildren(...lines.map((line,i)=>{
        const el=document.createElement(i===activeVariant?'strong':'span');
        el.textContent=line;
        return el;
    }));
}
function nativePreview(data) {
    return data && {
        timesUs:data.sequences.map(seq=>seq.map(frame=>frame.timeUs)),
        pairs:data.pairs.map(pair=>[pair.reference,pair.candidate]),
        skipped:data.skipped,partial:data.partial,truncated:data.truncated,seek:data.seek
    };
}

// Only a completed, explicitly requested score for these exact original
// files can accompany a measurement. No live inputs or program proxies.
function fullFile(file) {
    return file instanceof File && file.size>0 && file.size<=256*1024**2 &&
        !file.transportTrim && !hlsSegments.has(file) && !/^video\/mp2t\b/i.test(file.type) &&
        !/\.(?:ts|mts|m2ts|m3u8)$|\(TS (?:preview|copy \d+ · P\d+(?: · video only)?)\)\.mp4$/i.test(file.name);
}
function fileMeasurement() {
    if (sides.some(k=>fromURL[k] || packetOnly[k] || recordings[k] ||
        !fullFile(localFiles[k]))) return;
    const player=$('player-version').textContent.trim() || document.body.dataset.playerBuild;
    const score=vmaf.tapeEvidence(player);
    // mountVmaf verified each digest against the currently selected File.
    if (score && tapeVmaf(score,score.source_sha256)) return score;
}

// Park score evidence while the original File objects are still selected.
// Never read an inactive slot from the current quality panel. Archived
// evidence is read-only and is never inserted into the live score cache.
function trackMeasurement(slot,prior=variants[slot]?.measurement) {
    const saved=prior || variants[slot]?.archived?.measurement;
    if (slot!==batchSlot()) return saved;
    const next={slot};
    const score=fileMeasurement();
    if (score) {
        next.vmaf=score;
        next.vmaf_graph=vmaf.tapeGraph();
        const cursor=vmaf.tapeSelection();
        if (cursor) next.cursor=cursor;
    } else if (saved?.vmaf) {
        next.vmaf=saved.vmaf;
        if (saved.vmaf_graph) next.vmaf_graph=saved.vmaf_graph;
        if (saved.cursor) next.cursor=saved.cursor;
    }
    const snapshot=comparisonSnapshot();
    const votes=snapshot?snapshot.ratings.map(({type,score,pair})=>({type,score,pair:pair||null})):saved?.ratings;
    if (votes?.length) next.ratings=votes;
    return next.vmaf || next.ratings ? next : undefined;
}
function measurementLine({measurement:m}) {
    return (m?.vmaf?'Saved VMAF · NEG '+(m.vmaf.mean_milli.neg/1000).toFixed(3):'No saved VMAF')+
        (m?.ratings?' · Ratings '+m.ratings.length:'');
}
function showArchivedTrack() {
    const archived=variants[activeVariant]?.archived;
    if (!archived) return;
    const box=$('tape-review'), details=document.createElement('details'), summary=document.createElement('summary');
    details.open=true;
    summary.textContent='TapeDeck · B'+(activeVariant+1)+' · '+measurementLine(archived);
    details.append(summary);
    const {measurement:m,preview,readings}=archived;
    if (m?.vmaf) showFileMeasurement(details,m.vmaf,m.vmaf_graph,m.cursor);
    if (preview?.pairs.length && (m?.ratings || readings?.length))
        showSavedPair(details,{...archived,ratings:m?.ratings});
    box.replaceChildren(details);
    box.hidden=false;
}
// Save active only can extract a checked slot for the CLI record step.
// A fresh comparison supplies its own ratings and preview, never older votes.
function activeTapeEvidence() {
    const archived=encodePair && variants[activeVariant]?.archived;
    const saved=archived?.measurement;
    const current=fileMeasurement();
    const score=current || saved?.vmaf;
    const graph=current?vmaf.tapeGraph():saved?.vmaf_graph;
    const view=tapeView(current && graph);
    if (!current && saved?.cursor) (view.selection??={}).quality=saved.cursor;
    if (archived && !result) {
        if (archived.readings?.length) view.readings=archived.readings;
        if (saved?.ratings) view.ratings=saved.ratings;
    }
    return {score,graph,view};
}
function canSavePreview(media) {
    return globalThis.crypto?.subtle && sides.every(k=>recordings[k] ?
        !desktop && recordings[k].video===media[k] && media[k] instanceof File : fullFile(media[k]));
}
function tapeView(graph) {
    const view={};
    const selection={};
    const snap=comparisonSnapshot();
    if (snap?.result.pairs.length) {
        view.readings=snap.result.pairs.map(p=>[p.distance,p.mse]);
        const picture=signals.pictureEvidence(snap.result,viewer.pictureChoice());
        if (picture) view.picture=picture;
        const cursor=gapCursor();
        if (cursor!=null) selection.gapStep=cursor;
        else if (snap.result.pairs[snap.position]) selection.previewPair=snap.position;
        const copy=reviewCopy.snapshot();
        if (copy) view.reviewCopy=copy;
        // Only retain complete visual hints from this comparison. Never derive
        // likelihood from a saved timeline or turn a gap into a scored pair.
        const hints=snap.result.copyHints;
        if (hints?.size) {
            const starts=[];
            for (const [i,h] of hints) {
                const next=hints.get(i+1);
                if (h.candidate===i && h.reason==='similar-neighbors' &&
                    next?.candidate===i+1 && next.reason===h.reason) starts.push(i);
            }
            if (starts.length) view.likely={reason:'similar-neighbors',starts};
        }
        const audio=desk.audioEvidence(snap.result);
        if (audio) {
            // An overlong or unavailable sync trace must not erase valid levels.
            if (!validTapeAudio(audio,snap.result)) audio.driftUs=[];
            if (validTapeAudio(audio,snap.result)) view.audio=audio;
        }
        if (snap.ratings.length) view.ratings=snap.ratings.map(r=>({...r,pair:r.pair || null}));
    }
    const quality=graph && vmaf.tapeSelection();
    if (quality) selection.quality=quality;
    if (Object.keys(selection).length) view.selection=selection;
    return view;
}

// Never turn a stored pair into a new match. Restore the pointer on an
// identical sample map only. Direct playback can seek by time independently.
function restorePair(bookmark,index,gap=null) {
    if (bookmark!==savedPair) return;
    const {preview,startMs,lengthMs,note}=bookmark;
    if (!result) {
        const [a,b]=gap?.indices??preview.pairs[index];
        const starts={a:preview.timesUs[0][a],b:preview.timesUs[1][b]};
        const target=a==null?'b':b==null?'a':'both';
        // A TS proxy must be decoded again. Keep its saved cursor pending.
        if (sides.some(k=>recordings[k]?.video)) {
            bookmark.resume={index,gap};
            return run(false,false);
        }
        return watch(target,{index,starts,note,gap});
    }
    if (!completed || !sides.every((side,i)=>result.starts[side]===startMs[i]*1000) ||
        (completed.span===null ? null : Math.round(completed.span*1000))!==lengthMs || !samePreviewMap(preview)) {
        note.textContent='This preview has different timing or pairs. The saved position was left unchanged.';
        return;
    }
    player.stop();
    // Apply a saved draft once, only after the original preview map matches.
    // Revisiting the saved pair later must not overwrite subsequent edits.
    reviewCopy.restore(bookmark.reviewCopy);
    bookmark.reviewCopy=undefined;
    if (gap) {
        if (!review) setReview(true);
        note.textContent=resumeGap(gap.step)?'Showing the saved gap. No score.':'This gap is unavailable.';
        return;
    }
    visit(index);
    note.textContent='Showing pair '+(index+1)+' on the matching preview.';
}
function showSavedPair(container,settings,draft) {
    for (const side of sides) if (settings.packets?.[side])
        showPacketSnapshot(container,side,settings.packets[side]);
    const index=settings.selection?.previewPair,gap=savedGap(settings);
    const resume=gap || index!=null?{index,gap}:null;
    if (!resume && !settings.likely && !settings.readings && !settings.ratings && !settings.audio && !settings.picture) return;
    const {preview,startMs,lengthMs}=settings;
    const note=document.createElement('small');
    note.setAttribute('role','status');
    // Swift omits an open-ended length while browser saves use null.
    const bookmark={preview,startMs,lengthMs:lengthMs??null,note,resume,reviewCopy:draft};
    savedPair=bookmark;
    savedPreview(container,settings,(index,gap)=>{
        if (task) note.textContent='Wait for the current analysis to finish.';
        else restorePair(bookmark,index,gap);
    });
    container.append(note);
}

function showFileMeasurement(container,v,graph,quality) {
    const title=document.createElement('strong'), info=document.createElement('p'), tools=document.createElement('small');
    const mean=k=>(v.mean_milli[k]/1000).toFixed(3);
    const assumed=sides.flatMap((k,i)=>v.assumed709[i]?[k.toUpperCase()]:[]).join(' and ');
    title.textContent='Saved VMAF · Full files · A '+v.scored+'/'+v.counts[0]+' · B '+v.scored+'/'+v.counts[1]+' scored';
    info.textContent=(v.signal==='hlg-code-values'?'HLG signal only · No HDR viewing prediction. ':
        assumed?'Limited BT.709 assumed for '+assumed+'. ':'BT.709 · ')+
        'Scored pairs only · NEG '+mean('neg')+' · v1 '+mean('v1')+' · Legacy '+mean('legacy')+'.';
    const scaling=v.kernel==='identity'?'Direct · No scaling':v.kernel;
    tools.textContent=v.target.join(' × ')+' · '+scaling+' · '+v.format+' · VideoBench '+v.player+
        ' · '+v.engine+' · libvmaf '+v.version+' · '+Object.values(v.models).join(' · ');
    container.append(title,info,tools);
    if (graph) {
        const view=document.createElement('button');
        view.type='button';
        view.className='console-key';
        view.textContent='View saved graphs';
        view.setAttribute('aria-haspopup','dialog');
        view.setAttribute('aria-controls','vmaf-view');
        view.onclick=()=>vmaf.openTapeGraph(v,graph,quality);
        container.append(view);
    } else {
        const note=document.createElement('small');
        note.textContent='Summary only. This revision has no saved frame scores.';
        container.append(note);
    }
}

function reviewPosition(number,count) {
    if (!Number.isInteger(number)||!Number.isInteger(count)||number<1||number>count||count>64) return '';
    return 'Review '+number+' of '+count+(number===count?' · Latest':' · Earlier result');
}

// A saved sweep is data, never permission to encode. Pin both deck identities
// until the operator confirms a new job in the ordinary encoder dialog.
function offerRecipe(parent,config,label) {
    if(!tapeRecipe(config,1))return;
    const a=localFiles.a,b=localFiles.b;
    const action=document.createElement('button');
    action.type='button';
    action.className='console-key';
    action.dataset.replay='recipe';
    action.textContent='Review '+label+' settings';
    action.onclick=()=>{
        if(task||!a||localFiles.a!==a||localFiles.b!==b||fromURL.a||isTransportPreview(a)) {
            status('Wait for the current operation or reopen the saved pair to use these settings.',true);
            return;
        }
        reviewEncoder(config,{a,b,label});
    };
    parent.append(action);
}

// Browser shelf loads replace both decks. The explicitly pinned column is
// independent of those decks. On Mac each open normally creates a new window.
let pinnedReview=null;
function compareControl(host,settings,source) {
    const column=reviewColumn(settings,source);
    if (!column) return;
    const area=document.createElement('section'), action=document.createElement('button');
    area.className='revision-view';
    action.className='console-key';
    action.type='button';
    const note=document.createElement('small'), view=document.createElement('div');
    note.setAttribute('role','status');
    area.append(action,note,view);
    host.append(area);
    if (!desktop) {
        const render=()=>{
            view.replaceChildren();
            action.textContent=pinnedReview?'Unpin review':'Pin for comparison';
            action.setAttribute('aria-pressed',String(!!pinnedReview));
            if (!pinnedReview) note.textContent='Keep this summary while you open another saved review in this tab.';
            else if (pinnedReview===column) note.textContent='Pinned. Open a second saved comparison in TapeDeck.';
            else {
                note.textContent='Pinned on the left · Open on the right';
                compareReviews(view,pinnedReview,column);
            }
        };
        action.onclick=()=>{
            pinnedReview=pinnedReview?null:column;
            render();
        };
        render();
        return;
    }
    const dismiss=document.createElement('button');
    dismiss.type='button';
    dismiss.className='console-key';
    dismiss.textContent='Close comparison';
    dismiss.hidden=true;
    dismiss.onclick=()=>{
        view.replaceChildren();
        dismiss.hidden=true;
        note.textContent='Other review closed. Your decks are unchanged.';
    };
    area.append(dismiss);
    action.textContent='Compare with tape…';
    note.textContent='Choose another saved A/B folder. Your decks stay in place.';
    action.onclick=async()=>{
        if (action.disabled || !area.isConnected) return;
        action.disabled=true;
        note.textContent='Choose a folder to verify…';
        try {
            const raw=await desktop.postMessage({op:'compareTape'});
            if (!area.isConnected) return;
            if (!raw) { note.textContent='Cancelled. Both decks are unchanged.'; return; }
            const other=JSON.parse(raw);
            const {packets,delivery,reviewCopy,...metrics}=other.settings;
            const hashes=other.decks.map(d=>d.sha256);
            if (other.format!=='groovy-tape/1' || other.queue || other.decks.map(d=>d.side).join(',')!=='a,b' ||
                !hashes.every(h=>/^[0-9a-f]{64}$/.test(h)) ||
                (packets!==undefined && !validRemuxPackets(other.settings,other.decks,!!other.reviewSelection)) ||
                !measuredTapeSettings(metrics,hashes,!!packets)) throw Error();
            const number=other.reviewSelection?.number;
            const next=reviewColumn(other.settings,{name:number?'Review '+number:'Other tape',hashes,
                recipe:tapeRecipe(other.reviewRecipe,1)?other.reviewRecipe.variants[0]:null});
            if (!next) throw Error();
            compareReviews(view,column,next);
            dismiss.hidden=false;
            note.textContent='Open on the left · Other tape on the right';
        } catch {
            note.textContent='Could not compare. Choose a verified A/B tape with saved results. The current view is unchanged.';
        } finally {action.disabled=false;}
    };
}

function mountMacTapes() {
    if (!desktop) return;
    const input = document.createElement('input');
    input.type='file';
    input.multiple=true;
    input.hidden=true;
    input.id='native-tape-input';
    document.body.append(input);
    let waiting=null;
    window.groovyTape = Object.freeze({
        async snapshot(both=false) {
            // The native File menu uses this same snapshot. Never silently
            // save A alone while B shows a file that still lives on disk.
            if (savedB) return false;
            const settings=comparisonSettings();
            const active=sides.filter(side=>files[side]);
            if (!settings || task || !active.length || active.some(s=>fromURL[s] || !localFiles[s])) return null;
            const grants=active.map(s=>selected[s]);
            if (!(await Promise.all(grants)).every(Boolean) || task ||
                active.some((s,i)=>selected[s]!==grants[i])) return null;
            const current=comparisonSettings();
            if (!current || !sameComparison(settings,settings)) return null;
            const base={sides:active,startMs:sides.map(s=>Math.round(current.starts[s]/1000)),
                lengthMs:current.span===null ? null : Math.round(current.span*1000)};
            if (both) {
                if (!encodePair || active.length!==2 || variants.length!==2 ||
                    variants[activeVariant]?.file!==localFiles.b) return null;
                const tracks=variants.map((v,i)=>({
                    cueMs:i===activeVariant?base.startMs[1]:Math.round(Number(v.cue)*1000),
                    preview:v.outcome?.preview ?? null, readings:v.outcome?.readings ?? null,
                    measurement:trackMeasurement(i)
                }));
                if (tracks.some(t=>!Number.isSafeInteger(t.cueMs) || t.cueMs<0)) return null;
                // Swift supplies the original encoder settings and media identities.
                return JSON.stringify({...base,preview:null,experiment:null,run:{active:activeVariant,tracks}});
            }
            const preview=nativePreview(result) ?? variants[activeVariant]?.outcome?.preview ?? null;
            const {score,graph,view}=activeTapeEvidence();
            const packets={};
            for (const side of active) {
                const file=localFiles[side];
                if (!recordings[side] || recordings[side].file!==file || isTransportPreview(file)) continue;
                const saved=meter.snapshot(side,{file});
                if (saved) packets[side]=saved;
            }
            return JSON.stringify({...base,preview,vmaf:score,vmaf_graph:graph,...view,
                packets:Object.keys(packets).length?packets:undefined,
                delivery:active.includes('a') ? deliveryEditor?.snapshot() : undefined,
                experiment:comparisonSnapshot() ? trial.snapshot() : null});
        },
        prepare(json,copies={}) {
            if (waiting || task || result || sides.some(s=>files[s])) return false;
            waiting={tape:JSON.parse(json),copies};
            return true;
        }
    });
    input.onchange=async()=>{
        const {tape,copies}=waiting || {};
        waiting=null;
        const items=Array.from(input.files);
        input.value='';
        if (!tape || task || result || sides.some(s=>files[s])) return;
        const {settings,decks,queue}=tape;
        // The verified tape and queue describe original bytes. A temporary
        // copy has its own fixed slot name and size supplied by the Mac.
        const member=(side,ext,bytes)=>{
            const copy=Object.hasOwn(copies,side);
            if (copy && ext!=='mp4') return;
            const name=side.toUpperCase()+(copy?' (AV1 playback).mp4':'.'+ext);
            return items.find(f=>f.name===name && f.size===(copy?copies[side]:bytes));
        };
        const source=queue?nativeQueueFiles(tape,items,member):
            decks.map(d=>member(d.side,d.ext,d.bytes));
        if (!source || source.some(f=>!f) || items.length!==source.length) {
            status('Tape files changed. Open the original folder again.',true);
            return;
        }
        // Local encoder and review copy controls stay outside measurement data.
        const {delivery:draft,reviewCopy,packets,...metrics}=settings;
        if (packets!==undefined && (queue || !validRemuxPackets(settings,decks,!!tape.reviewSelection))) {
            status('The saved packet graph does not match this tape. Reopen the original folder.',true);
            return;
        }
        const savedPreviewData=['selection','readings','ratings','audio','picture','likely'].some(k=>k in settings);
        if (('vmaf_graph' in settings || savedPreviewData) && !measuredTapeSettings(metrics,decks.map(d=>d.sha256))) {
            status('The saved measurement or position does not match this tape. Reopen the original folder.',true);
            return;
        }
        const run=settings.run;
        const safeLabel=d=>(copies[d.side]?'AV1 playback · ':'')+
            d.label.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,128);
        if (queue) {
            // Selecting A first clears native B slots on an empty window.
            select('b',source.slice(1));
            select('a',[source[0]]);
            display('name-a',safeLabel(decks[0]));
        } else if (run) {
            if (tape.format!=='groovy-tape/2' || decks.map(d=>d.side).join(',')!=='a,b1,b2' ||
                ![0,1].includes(run.active) || run.tracks?.length!==2 || run.recipe?.variants?.length!==2 ||
                run.tracks.some((t,i)=>!t || ('measurement' in t && !validTrackMeasurement(t.measurement,i,
                    [decks[0].sha256,decks[i+1].sha256],t.preview?.pairs)))) {
                status('This experiment is incomplete. The current decks are unchanged.',true);
                return;
            }
            // Bind B by granted slot before selecting A. A single-file setup
            // would otherwise clear the native grants for both variants.
            select('b',source.slice(1));
            select('a',[source[0]]);
            display('name-a',safeLabel(decks[0]));
            for (const [i,item] of variants.entries()) {
                item.title=(i+1)+' · '+safeLabel(decks[i+1]);
                labelVariant(item,false);
                item.cue=String(run.tracks[i].cueMs/1000);
            }
            $('start-b').value=variants[0].cue;
            if (run.active) {
                await switchVariant(run.active);
                if (activeVariant!==run.active) return;
            }
        } else {
            for (const [index,d] of decks.entries()) {
                select(d.side,[source[index]]);
                display('name-'+d.side,safeLabel(d));
            }
        }
        const grants=settings.sides.map(s=>selected[s]);
        const allowed=await Promise.all(grants);
        if (settings.sides.some((s,i)=>selected[s]!==grants[i])) return;
        if (!allowed.every(Boolean)) {
            clear();
            status('The tape could not be verified. Reopen the original folder.',true);
            return;
        }
        sides.forEach((s,i)=>{$('start-'+s).value=String(settings.startMs[i]/1000)});
        setAnalysisLength(settings.lengthMs==null?'':String(settings.lengthMs/1000));
        if (queue) {
            await tapeShelf.bindReceipt(source[0],source.slice(1),{...queue,source:decks[0]},settings);
            sync();
            return;
        }
        if (run) {
            encodePair={recipe:run.recipe};
            run.tracks.forEach(({preview,readings,elapsedMs,measurement,cueMs},i)=>{
                variants[i].outcome=preview?{preview,readings}:null;
                variants[i].elapsedMs=elapsedMs;
                variants[i].archived={preview,readings,measurement,lengthMs:settings.lengthMs,
                    startMs:[settings.startMs[0],cueMs]};
            });
            showArchivedTrack();
            sync();
            $('tab-report').click();
            status('Both encodes reopened · B'+(run.active+1)+' selected. Review saved counts in Report or compare again.');
            return;
        }
        sync();
        const parts=['Tape opened.'];
        if (draft && settings.sides.includes('a') && !tape.reviewSelection)
            parts.push(deliveryEditor.restore(draft));
        const old=settings.preview;
        const position=reviewPosition(tape.reviewSelection?.number,tape.reviewSelection?.count);
        if(position)parts.push(position+'.');
        if (old) {
            const affected=flags=>['A','B'].filter((_,i)=>flags[i]).join(' and ');
            parts.push('Saved preview in Tape.json · '+old.pairs.length+' pairs.');
            if (old.skipped.some(Boolean)) parts.push('Capture warning on '+affected(old.skipped)+'.');
            if (old.partial.some(Boolean)) parts.push('Partial preview on '+affected(old.partial)+'.');
            if (old.truncated.some(Boolean)) parts.push('Selected excerpt on '+affected(old.truncated)+'.');
            if (old.seek) parts.push('Approximate seek times.');
        }
        const recipe=tapeRecipe(tape.reviewRecipe,1);
        const measured=tapeVmaf(settings.vmaf,decks.map(d=>d.sha256));
        if(recipe || measured || savedPreviewData || packets || old) {
            const box=$('tape-review');
            const details=document.createElement('details');
            const summary=document.createElement('summary');
            summary.textContent='TapeDeck · '+(position||'Saved result')+(old?' · '+coverageLine(old):'')+(measured?' · VMAF':'');
            details.append(summary);
            if (settings.sides.join(',')==='a,b') compareControl(details,settings,{
                name:position?'Review '+tape.reviewSelection.number:'Open tape',
                hashes:decks.map(d=>d.sha256),recipe:recipe?tape.reviewRecipe.variants[0]:null});
            showSavedPair(details,settings,reviewCopy);
            if (savedPreviewData || packets) {
                details.open=true;
                $('tab-report').click();
            }
            if (measured) {
                details.open=true;
                showFileMeasurement(details,settings.vmaf,settings.vmaf_graph,settings.selection?.quality);
                parts.push('Saved full-file VMAF is in Report.');
                $('tab-report').click();
            }
            if (recipe) offerRecipe(details,tape.reviewRecipe,'saved encode');
            box.replaceChildren(details);
            box.hidden=false;
        }
        showArchivedTrial(nativeReview(settings));
        parts.push('Play or run a fresh analysis.');
        status(parts.join(' '));
    };
    queueMicrotask(()=>window.dispatchEvent(new Event('groovytapeready')));
}
mountMacTapes();

// Local storage is an explicit action. The desktop loopback port changes on
// relaunch, so Mac tape folders stay separate from the browser database.
function mountSavedResults() {
    if (desktop || !globalThis.isSecureContext || !globalThis.crypto?.subtle) {
        $('save-policy').textContent=desktop ? 'File → Save Local Tape copies the active clips.' :
            'Results stay in this window unless exported.';
        return;
    }
    const drawer=$('results-drawer'), open=$('saved-results'), save=$('keep-result'),
        reopen=$('open-result'), forget=$('forget-results');
    const note=message=>display('saved-note',message);
    let pending=null;
    open.hidden=false;
    open.disabled=!!task;
    function update() {
        save.disabled=!!pending || !comparisonSnapshot();
        reopen.disabled=!!pending || !!task || !comparisonFiles() || !comparisonSettings();
        forget.disabled=!!pending;
        display('saved-close',pending?'Cancel':'Close');
    }
    open.addEventListener('click',()=>{
        player.stop();
        update();
        note(result?.encodeOrder?'Encoder order stays with this take in this session. Save VMAF JSON for a separate report.':
            !save.disabled?'Ready to save this result.':!reopen.disabled?
            'Analyze to save a new result or reopen one for these files.':'Choose a local reference and encode to save or reopen.');
        drawer.showModal();
    });
    function cancel() {
        pending?.abort();
        pending=null;
    }
    drawer.addEventListener('cancel',cancel);
    drawer.addEventListener('close',()=>{if(!drawer.open)cancel()});
    $('saved-close').addEventListener('click',()=>{cancel();drawer.close()});
    window.addEventListener('pagehide',cancel);
    function valid(snapshot, selected) {
        const r=snapshot?.result;
        const at=(i,n)=>Number.isSafeInteger(i) && i>=0 && i<n;
        const both=x=>Array.isArray(x) && x.length===2;
        if (!r || !r.starts || !sameComparison(r,snapshot) || !both(r.sequences) || !both(r.metadata) ||
            ![r.partial,r.truncated,r.skipped].every(v=>both(v) && v.every(x=>typeof x==='boolean')) ||
            r.partial.some(Boolean) || r.tones || !Array.isArray(r.pairs) || r.pairs.length>OVERVIEW_LIMIT ||
            !at(snapshot.side,2) || !both(snapshot.positions) || !at(snapshot.split,101) ||
            !Array.isArray(snapshot.ratings) || snapshot.ratings.length>128 ||
            !Array.isArray(r.audioTracks) || r.audioTracks.length>2) return false;
        for (const [i,seq] of r.sequences.entries()) {
            const m=r.metadata[i], track=r.audioTracks[i];
            if (!m || m.remote || m.bytes!==selected[sides[i]].size || !Number.isFinite(m.duration) ||
                !Array.isArray(seq) || !seq.length || seq.length>OVERVIEW_LIMIT || !at(snapshot.positions[i],seq.length)) return false;
            if (track && (!Array.isArray(track.channels) || !at(track.channels.length-1,2) ||
                !at(track.bins-1,160) || !(track.syncEnvelope instanceof Float32Array) ||
                track.syncEnvelope.length>1048576 || !Number.isFinite(track.syncStepMs) ||
                track.syncStepMs<4 || track.syncStepMs>6 || track.start!==r.starts[sides[i]]/1e6 ||
                !Number.isFinite(track.duration) || track.duration<=0 || !at(track.binFrames-1,Number.MAX_SAFE_INTEGER) ||
                !Number.isInteger(track.sampleRate) || track.sampleRate<8000 || track.sampleRate>192000 ||
                !Number.isFinite(track.silencePct) || (track.correlation!==null && !Number.isFinite(track.correlation)) ||
                !track.channels.every(c=>['min','max','rms'].every(k=>c[k] instanceof Float32Array && c[k].length===track.bins)))) return false;
            let last=-1, pixels=0;
            for (const {timeUs,image} of seq) {
                if (!Number.isSafeInteger(timeUs) || timeUs<=last || !(image instanceof ImageData) ||
                    image.width*image.height>PREVIEW_PIXELS || image.width!==seq[0].image.width ||
                    image.height!==seq[0].image.height || (pixels+=image.width*image.height)>DECK_PIXELS) return false;
                last=timeUs;
            }
        }
        const [a,b]=r.sequences;
        if (r.windowCoverage!=null && (!both(r.windowCoverage) ||
            !r.sequences.every((seq,i)=>{
                const mask=r.windowCoverage[i];
                return mask instanceof Uint8Array && mask.length===seq.length && mask.every(v=>v<=1);
            }))) return false;
        if (r.pairs.length && (!at(snapshot.position,r.pairs.length) || a[0].image.width!==b[0].image.width ||
            a[0].image.height!==b[0].image.height)) return false;
        return r.pairs.every((p,i,rows)=>at(p.reference,a.length) && at(p.candidate,b.length) &&
            (!r.windowCoverage || (r.windowCoverage[0][p.reference] && r.windowCoverage[1][p.candidate])) &&
            at(p.distance,65) && (!i || (p.reference>rows[i-1].reference && p.candidate>rows[i-1].candidate)));
    }
    async function runSaved(action) {
        if (pending || task || !drawer.open) return;
        if (action==='delete' && !confirm('Delete all saved comparison results for this site in this browser? Open decks and original videos stay unchanged.')) return;
        const selected=comparisonFiles(), settings=comparisonSettings(), snapshot=comparisonSnapshot();
        const controller=pending=new AbortController(), {signal}=controller;
        update();
        try {
            if (action==='delete') {
                await clearComparisons(signal);
                if (!signal.aborted) note('Saved comparisons deleted. Open decks are unchanged.');
                return;
            }
            if (!selected || !settings) return;
            note('Checking both files on this device…');
            const key=await comparisonKey(selected,settings,signal);
            const current=()=>!signal.aborted && drawer.open && !task && sides.every(s=>selected[s]===localFiles[s]) && sameComparison(settings,settings);
            if (!current()) return;
            if (action==='save') {
                if (!valid(snapshot,selected)) return note('Only complete local comparisons can be saved.');
                const bytes=[...new Set(snapshot.result.sequences)].reduce((n,seq)=>n+seq.reduce((m,x)=>m+x.image.data.byteLength,0),0);
                await saveComparison(key,snapshot,bytes,signal);
                if (!signal.aborted) note('Saved in this browser. You can clear the decks now.');
            } else {
                const found=await loadComparison(key,signal);
                if (!current()) return;
                if (!found) return note('No saved result matches both files and these settings.');
                if (!valid(found,selected)) return note('Saved result is incomplete or incompatible. Choose Compare clips.');
                const data=found.result;
                // A reopened file no longer carries the original encoding session.
                delete data.copyHints;
                // Rebuild derived values from checked images and pair indices.
                await prepareActivity(data.sequences,signal);
                if (!current()) return;
                Object.assign(data,summarize(data.sequences,data.pairs));
                if (showComparison(found)) {
                    drawer.close();
                    status('Reopened this browser’s saved comparison for both selected files.');
                }
            }
        } catch (error) {
            if (!signal.aborted) note(error.name==='QuotaExceededError' || error instanceof RangeError ?
                'Not enough space. Try a shorter comparison or delete older results.' :
                'Could not access the saved result. Check browser storage and reselect the local files.');
        } finally {
            if (pending===controller) {pending=null;update()}
        }
    }
    save.addEventListener('click',()=>runSaved('save'));
    reopen.addEventListener('click',()=>runSaved('open'));
    forget.addEventListener('click',()=>runSaved('delete'));
}
mountSavedResults();
clear();

// Per-run state prevents an old Mac reply updating a replacement job.
// A missing denominator leaves the bar indeterminate. Only a verified file
// loaded into the selected deck completes the bar.
function encoderMeter(status, node, destination) {
    const panel=node('div','encode-meter'), bar=node('progress');
    const lamp=node('b','record-lamp','ENC');
    lamp.setAttribute('aria-hidden','true');
    lamp.hidden=true;
    const percent=node('strong'), info=node('span'), clock=node('time');
    const names={reading:'Reading the original', timing:'Checking frame times',
        decoding:'Opening the video decoder', preparing:'Preparing the encoder', encoding:'Encoding video',
        packaging:'Checking MPEG-TS before replacing B', checking:'Checking the movie', get loading(){return 'Loading deck '+destination();}, stopping:'Stopping encoder'};
    panel.id='encoder-progress';
    panel.hidden=true;
    bar.id='encode-meter';
    bar.max=100;
    bar.setAttribute('aria-label','Encoding progress');
    percent.setAttribute('aria-hidden','true');
    const line=node('div','record-line');
    line.append(lamp,status);
    panel.append(line,percent,bar,info,clock);
    let previous=0, start=0, timer, lastStage='', home;
    function time(seconds) {
        return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
    }
    // A stopped TS job leaves this same live region beside the retry control.
    // Restore its normal position before the next run or settings change.
    function pin(dock) {
        home=panel.nextElementSibling;
        dock.prepend(panel);
        panel.scrollIntoView({block:'nearest'});
    }
    function reset(message='') {
        if (home) {home.before(panel);home=null;}
        clearInterval(timer);
        previous=0;
        lastStage='';
        lamp.hidden=true;
        panel.hidden=!message;
        bar.hidden=info.hidden=clock.hidden=percent.hidden=true;
        bar.removeAttribute('value');
        bar.removeAttribute('aria-valuetext');
        percent.textContent=info.textContent=clock.textContent='';
        status.textContent=message;
    }
    function show(stage,detail='',fraction=null,variant=1,count=1) {
        const title=(count>1?'Copy '+variant+' of '+count+' · ':'')+names[stage];
        if (title!==lastStage) {
            lastStage=title;
            status.textContent=title+'…';
        }
        const value=fraction==null ? null :
            Math.min(99,Math.floor(100*(variant-1+Math.min(1,fraction))/count));
        if (value!=null) {
            previous=Math.max(previous,value);
            if (bar.getAttribute('value')!==String(previous)) {
                bar.value=previous;
                percent.textContent=previous+'%';
            }
        } else if (!previous) {
            bar.removeAttribute('value');
            percent.textContent='';
        }
        // Loading and stopping can change the stage without moving the bar.
        const description=value!=null || previous ? previous+'% · '+title : title;
        if (bar.getAttribute('aria-valuetext')!==description) bar.setAttribute('aria-valuetext',description);
        info.textContent=detail || (stage==='stopping'?'Cancelling…':'Working on this device');
    }
    function begin() {
        reset();
        lamp.hidden=panel.hidden=bar.hidden=info.hidden=clock.hidden=percent.hidden=false;
        start=performance.now();
        const tick=()=>{ clock.textContent=time((performance.now()-start)/1000)+' elapsed'; };
        tick();
        timer=setInterval(tick,1000);
        show('reading');
    }
    function native(sample,count) {
        if (!sample || sample.variants!==count) return;
        const {stage,variant,frame,elapsedUs,durationUs}=sample;
        if (!['reading','encoding','checking','loading'].includes(stage) ||
            !Number.isInteger(variant) || variant<1 || variant>count ||
            !Number.isSafeInteger(frame) || frame<0 || !Number.isSafeInteger(elapsedUs) || elapsedUs<0) return;
        const duration=Number.isSafeInteger(durationUs) && durationUs>0 ? durationUs : null;
        const detail=frame>0?'Frame '+frame+' · '+time(elapsedUs/1e6)+
            (duration?' / '+time(duration/1e6):''):'';
        show(stage,detail,duration && frame>0 ? elapsedUs/duration : null,variant,count);
    }
    function finish(message) {
        clearInterval(timer);
        status.textContent=message;
        lamp.hidden=true;
        bar.value=100;
        percent.textContent='100%';
        bar.setAttribute('aria-valuetext','100% · Ready in deck '+destination());
        info.textContent='Encoding complete';
        clock.textContent=time((performance.now()-start)/1000)+' elapsed';
    }
    function fail(error) {
        const where=lastStage+(previous?' · '+previous+'%':'');
        const reason=String(error?.message || error?.name || error || 'Unknown error').slice(0,280);
        reset('Encoding stopped · '+where+'. '+reason);
    }
    return {panel,begin,show,native,finish,reset,fail,pin};
}

// BEGIN DELIVERY ARGS
function deliveryArgs(v, describe=false) {
  // Build argv from settings only. Always run in a new directory, especially
  // for HLS, where the muxer writes segments separately from the playlist.
  function check(ok, message) { if (!ok) throw new Error(message); }
  function has(list, val) { return list.split(" ").indexOf(val) !== -1; }
  check(v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype &&
    !Object.getOwnPropertySymbols(v).length, "Use a plain delivery settings object.");
  // Both the form and the native validator read the same container profiles.
  const encoders = {h264:"libx264",hevc:"libx265",mpeg2:"mpeg2video",av1:"libsvtav1",vp9:"libvpx-vp9",prores:"prores_ks"};
  const containers = {
    mp4:{muxer:"mp4",video:["h264","hevc","av1"],audio:["aac","ac3"],text:true},
    mov:{muxer:"mov",video:["h264","hevc","prores"],audio:["aac","pcm","ac3"],text:true},
    ts:{muxer:"mpegts",video:["h264","hevc","mpeg2"],audio:["aac","ac3","mp2"]},
    mxf:{muxer:"mxf",video:["mpeg2","prores"],audio:["pcm"]},
    webm:{muxer:"webm",video:["vp9","av1"],audio:["opus"]},
    hls:{muxer:"hls",video:["h264","hevc"],audio:["aac"]}
  };
  const choices = {
    codec: Object.keys(encoders).join(" "), container: Object.keys(containers).join(" "),
    fps: "30000/1001 source 24000/1001 24 25 30 50 60000/1001 60",
    scan: "progressive deinterlace tff bff", pixel: "yuv420p yuv420p10le yuv422p yuv422p10le yuv444p yuv444p10le",
    color: "source bt709 bt601-pal bt601-ntsc bt2020-pq bt2020-hlg", range: "source limited full",
    keyPlacement: "target force",
    audio: "aac mp2 ac3 pcm opus none", captions: "omit text", mode: "vbr cbr crf", scaler: "lanczos bicubic bilinear area",
    speed: "medium ultrafast superfast veryfast faster fast slow slower veryslow",
    tune: "none film animation grain fastdecode zerolatency psnr ssim",
    profile: "auto baseline main high high10 high422 high444 main10 main422-10 main444-8 main444-10 lt standard hq 4444"
  };
  const numbers = {
    bitrate: [8000,100,200000], maxrate: [0,0,400000], bufsize: [0,0,800000], muxrate: [0,0,500000],
    crf: [23,0,51], gop: [60,1,600], bframes: [2,0,8], audioRate: [192,32,512],
    audioHz: [48000,44100,96000], channels: [2,1,6], videoPid: [256,32,8186], audioPid: [257,32,8186],
    transportId: [1,1,65535], networkId: [65281,1,65535], tableVersion: [0,0,31],
    pmtPid: [0,0,8186], pcrPeriod: [0,0,1000], patPeriod: [0,0,10000], sdtPeriod: [0,0,10000],
    service: [1,1,65535], segment: [6,1,30], videoIndex: [0,0,255], audioIndex: [0,0,255],
    cropLeft: [0,0,7680], cropRight: [0,0,7680], cropTop: [0,0,7680], cropBottom: [0,0,7680],
    trimStart: [0,0,86400], trimLength: [0,0,86400], refs: [0,0,16], sceneThreshold: [0,0,100],
    lookahead: [0,0,250], avSpeed: [6,0,8]
  };
  if (describe === true) return {schema:"videobench.delivery-options.v1",encoders,containers,choices,numbers};
  const s = Object.create(null);
  Object.keys(choices).forEach(k => { s[k] = choices[k].split(" ")[0]; });
  Object.keys(numbers).forEach(k => { s[k] = numbers[k][0]; });
  s.size = "1920x1080";
  Object.getOwnPropertyNames(v).forEach(k => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    check(k in s && d.enumerable && "value" in d, "Unknown delivery setting.");
    const x = d.value;
    if (k in numbers) {
      const n = numbers[k], pattern = k === "trimStart" || k === "trimLength" ? /^\d{1,6}(?:\.\d{1,3})?$/ : /^\d{1,6}$/;
      check((typeof x === "number" || typeof x === "string") && pattern.test(String(x)) &&
        +x >= n[1] && +x <= n[2], k + " must be between " + n[1] + " and " + n[2] + ".");
      s[k] = +x;
    } else {
      check(typeof x === "string" && (k === "size" || has(choices[k], x)), "Choose a valid " + k + ".");
      s[k] = x;
    }
  });
  const c = s.codec, f = s.container, a = s.audio, pix = s.pixel;
  const x264 = c === "h264", x265 = c === "hevc", pro = c === "prores", mpeg = c === "mpeg2";
  const interlaced = s.scan === "tff" || s.scan === "bff", hls = f === "hls";
  const allowed = containers[f];
  check(allowed.video.includes(c), "Choose " + allowed.video.join(" or ") + " video for " + f.toUpperCase() + ".");
  check(a === "none" || allowed.audio.includes(a), "Choose " + allowed.audio.join(" or ") + " audio, or turn audio off.");
  check([44100,48000,96000].indexOf(s.audioHz) >= 0 && [1,2,6].indexOf(s.channels) >= 0, "Choose a listed audio rate and channel count.");
  if (a !== "none") {
    if (a === "opus" || f === "mxf") check(s.audioHz === 48000, "Use 48 kHz audio for Opus or MXF.");
    if (a === "ac3" || a === "mp2") {
      check(s.audioHz !== 96000, "Choose 44.1 or 48 kHz for AC-3 or MP2.");
      check(has(a === "mp2" ? "32 48 56 64 80 96 112 128 160 192 224 256 320 384" :
        "32 40 48 56 64 80 96 112 128 160 192 224 256 320 384 448 512", String(s.audioRate)), "Choose a standard audio bitrate such as 192 kb/s.");
    }
    check(a !== "mp2" || s.channels <= 2, "MP2 supports one or two channels.");
  }
  check(!mpeg || has("yuv420p yuv422p", pix), "Use 8-bit 4:2:0 or 4:2:2 for MPEG-2.");
  check(c !== "av1" || has("yuv420p yuv420p10le", pix), "Use 4:2:0 for SVT-AV1.");
  check(!pro || has("yuv422p10le yuv444p10le", pix), "Use 10-bit 4:2:2 or 4:4:4 for ProRes.");
  check(!s.color.startsWith("bt2020") || pix.endsWith("10le"), "Select a 10-bit pixel format before tagging HDR.");
  check(!interlaced || ((x264 || mpeg || pro) && has("25 30000/1001 30",s.fps)), "For interlace choose H.264, MPEG-2 or ProRes at 25, 29.97 or 30 frames/s.");
  check(s.keyPlacement !== "force" || (mpeg && f === "ts" && Object.hasOwn(v,"gop")),
    "To force key pictures, choose MPEG-2 in MPEG-TS and set a GOP length.");
  check(!mpeg || s.range !== "full", "Use limited range for MPEG-2.");
  check(s.mode !== "crf" || (!mpeg && !pro), "CRF needs H.264, HEVC, AV1 or VP9.");
  check(s.mode !== "cbr" || x264 || x265 || mpeg, "Choose H.264, HEVC or MPEG-2 for constant bitrate.");
  check(s.mode !== "cbr" || !s.maxrate || s.maxrate === s.bitrate, "In CBR, leave maximum rate at 0 or equal to the video rate.");
  check(s.mode !== "vbr" || !s.maxrate || s.maxrate >= s.bitrate, "Maximum rate must reach the video bitrate.");
  check(!s.bufsize || s.maxrate || s.mode === "cbr", "Set a maximum rate when specifying a buffer.");
  check(!(pro || c === "av1") || (!s.maxrate && !s.bufsize), "Clear maximum rate and buffer for these encoder presets.");
  if (x264 || x265 || mpeg) {
    check(s.bframes < s.gop, "Use fewer B-frames than the GOP length.");
    check(!mpeg || s.bframes <= 2, "Choose at most two MPEG-2 B-frames.");
  }
  if (s.profile !== "auto") {
    const profiles = x264 ? {baseline:"yuv420p",main:"yuv420p",high:"yuv420p",high10:"yuv420p10le",high422:"yuv422p yuv422p10le",high444:"yuv444p yuv444p10le"} :
      x265 ? {main:"yuv420p",main10:"yuv420p10le","main422-10":"yuv422p yuv422p10le","main444-8":"yuv444p","main444-10":"yuv444p10le"} :
      pro ? {lt:"yuv422p10le",standard:"yuv422p10le",hq:"yuv422p10le","4444":"yuv444p10le"} : {};
    check(profiles[s.profile] && has(profiles[s.profile],pix), "Choose Auto or a profile matching the codec and pixel format.");
    check(s.profile !== "baseline" || (!interlaced && !s.bframes), "Baseline needs progressive video without B-frames.");
  }
  const args = ["ffmpeg","-hide_banner","-n","-protocol_whitelist","file","-i","input.mov","-map","0:v:" + s.videoIndex];
  if (a !== "none") args.push("-map","0:a:" + s.audioIndex + (s.audioIndex ? "" : "?"));
  if (s.captions === "text") {
    check(allowed.text, "Choose MP4 or MOV for a separate text track.");
    check(!s.trimStart && !s.trimLength, "Clear trim to keep a separate text track.");
    // A requested track must exist. Do not silently omit it or accept arbitrary stream selectors.
    args.push("-map","0:s:0","-c:s","mov_text");
  }
  args.push("-map_metadata","-1","-map_chapters","-1");
  if (s.trimStart) args.push("-ss",String(s.trimStart));
  if (s.trimLength) args.push("-t",String(s.trimLength));
  const vf = [];
  if (s.scan === "deinterlace") vf.push("bwdif=mode=send_field:parity=auto:deint=all");
  else vf.push("bwdif=mode=" + (interlaced ? "send_field" : "send_frame") + ":parity=auto:deint=interlaced");
  const dx = s.cropLeft + s.cropRight, dy = s.cropTop + s.cropBottom;
  if (dx || dy) {
    check([s.cropLeft,s.cropRight,s.cropTop,s.cropBottom].every(n => n % 2 === 0), "Crop by even numbers of pixels.");
    vf.push("crop=iw-" + dx + ":ih-" + dy + ":" + s.cropLeft + ":" + s.cropTop);
  }
  if (s.fps !== "source") vf.push("fps=" + (interlaced ? {25:"50","30000/1001":"60000/1001",30:"60"}[s.fps] : s.fps));
  const range = s.range === "source" ? "" : ":out_range=" + (s.range === "limited" ? "tv" : "pc");
  if (s.size === "fit720") {
    check(!interlaced, "Choose progressive output for Fit up to 720p.");
    const ratio = "min(1,min(1280/iw,720/ih))";
    vf.push("scale='2*min(floor(iw/2),round(iw*"+ratio+"/2))':'2*min(floor(ih/2),round(ih*"+ratio+"/2))':flags="+s.scaler+range);
  } else if (s.size !== "source") {
    check(/^[1-9]\d{1,3}x[1-9]\d{1,3}$/.test(s.size), "Use width x height, for example 1920x1080.");
    const wh = s.size.split("x").map(Number), w = wh[0], h = wh[1];
    check(w % 2 === 0 && h % (interlaced ? 4 : 2) === 0 && Math.min(w,h) >= 64 &&
      Math.min(w,h) <= 4320 && Math.max(w,h) <= 7680, "Use even dimensions from 64×64 through 8K. Interlaced height must divide by four.");
    const dim = w + ":" + h;
    vf.push("scale=" + dim + ":flags=" + s.scaler + range + ":force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1",
      "pad=" + dim + ":(ow-iw)/2:(oh-ih)/2");
  } else if (range) vf.push("scale=iw:ih:flags=" + s.scaler + range);
  if (interlaced) vf.push("interlace=scan=" + s.scan + ":lowpass=complex");
  vf.push("format=" + pix);
  const videoOptions = ["-c:v",encoders[c],"-pix_fmt",pix];
  if (s.range !== "source") args.push("-color_range",s.range === "limited" ? "tv" : "pc");
  // These three fields describe the signal. They do not tone-map it.
  if (s.color !== "source") {
    const t = {bt709:["bt709","bt709","bt709"],"bt601-pal":["bt470bg","gamma28","bt470bg"],
      "bt601-ntsc":["smpte170m","smpte170m","smpte170m"],"bt2020-pq":["bt2020","smpte2084","bt2020nc"],
      "bt2020-hlg":["bt2020","arib-std-b67","bt2020nc"]}[s.color];
    vf.push("setparams=color_primaries=" + t[0] + ":color_trc=" + (t[1] === "gamma28" ? "bt470bg" : t[1]) + ":colorspace=" + t[2]);
  }
  args.push("-vf",vf.join(","),...videoOptions);
  if (pro) {
    args.push("-profile:v",s.profile === "auto" ? (pix === "yuv444p10le" ? "4444" : "hq") : s.profile);
    if (interlaced) args.push("-flags:v","+ildct");
  } else {
    if (s.mode === "crf") {
      args.push("-crf",String(s.crf));
      if (c === "vp9") args.push("-b:v","0");
    } else args.push("-b:v",s.bitrate + "k");
    if (s.mode === "cbr") args.push("-minrate:v",s.bitrate + "k");
    const cap = s.mode === "cbr" ? s.bitrate : s.maxrate;
    if (cap) args.push("-maxrate:v",cap + "k","-bufsize:v",(s.bufsize || 2 * cap) + "k");
    args.push("-g",String(s.gop));
    if (mpeg || x264 || x265) args.push("-bf",String(s.bframes));
    // MPEG-2 can move an I picture to the next reference slot to fit B pictures.
    // Anchor requests to output frame zero. Extra scene cuts do not move the grid.
    if (s.keyPlacement === "force") args.push("-force_key_frames:v","expr:gte(n,n_forced*" + s.gop + ")");
    if (mpeg && interlaced) args.push("-flags:v","+ildct+ilme");
    if (c === "av1") args.push("-preset",String(s.avSpeed));
    // Keep closely spaced camera pictures on their own ticks in Source mode.
    if (c === "av1" && f === "mp4" && s.fps === "source" && s.scan === "progressive")
      args.push("-fps_mode:v","passthrough","-enc_time_base:v","demux");
    if (c === "vp9") args.push("-cpu-used",String(s.avSpeed));
  }
  if (x264 || x265) {
    args.push("-preset",s.speed);
    if (s.profile !== "auto") args.push("-profile:v",s.profile);
    if (s.tune !== "none") {
      check(!x265 || s.tune !== "film", "HEVC does not offer film tuning.");
      check(s.tune !== "zerolatency" || (!s.bframes && !s.lookahead), "Zero latency needs zero B-frames and lookahead.");
      args.push("-tune",s.tune);
    }
    const params = [];
    if (interlaced) params.push(s.scan + "=1");
    if (s.refs) params.push("ref=" + s.refs);
    if (s.lookahead) {
      check(!x265 || s.lookahead > s.bframes, "HEVC lookahead must exceed the number of B-frames.");
      params.push("rc-lookahead=" + s.lookahead);
    }
    if (s.sceneThreshold) params.push("scenecut=" + s.sceneThreshold);
    if (s.mode === "cbr") params.push(x265 ? "strict-cbr=1" : "nal-hrd=cbr");
    if (hls) params.push("open-gop=0");
    if (params.length) args.push(x264 ? "-x264-params" : "-x265-params",params.join(":"));
    if (x265 && (f === "mov" || f === "mp4" || hls)) args.push("-tag:v","hvc1");
  }
  if (a === "none") args.push("-an");
  else {
    args.push("-c:a",{aac:"aac",ac3:"ac3",mp2:"mp2",pcm:"pcm_s16le",opus:"libopus"}[a],"-ar",String(s.audioHz),"-ac",String(s.channels));
    if (a !== "pcm") args.push("-b:a",s.audioRate + "k");
  }
  if (f === "mov" || f === "mp4") args.push("-movflags","+faststart");
  if (f === "ts") {
    check(a === "none" || s.videoPid !== s.audioPid, "Choose different video and audio PIDs.");
    const pmt = s.pmtPid || [4096,4097,4098].filter(n => n !== s.videoPid && n !== s.audioPid)[0];
    check(pmt >= 32, "Set the PMT PID to 32–8186 or use 0 for automatic selection.");
    check(pmt !== s.videoPid && (a === "none" || pmt !== s.audioPid), "Choose different PMT, video and audio PIDs.");
    args.push("-mpegts_service_id",String(s.service),"-mpegts_pmt_start_pid",String(pmt),"-streamid","0:" + s.videoPid);
    if (a !== "none") args.push("-streamid","1:" + s.audioPid);
    if (s.transportId !== 1) args.push("-mpegts_transport_stream_id",String(s.transportId));
    if (s.networkId !== 65281) args.push("-mpegts_original_network_id",String(s.networkId));
    if (s.tableVersion) args.push("-tables_version",String(s.tableVersion));
    if (s.pcrPeriod) args.push("-pcr_period",String(s.pcrPeriod));
    if (s.patPeriod) args.push("-pat_period",s.patPeriod + "ms");
    if (s.sdtPeriod) args.push("-sdt_period",s.sdtPeriod + "ms");
    if (s.muxrate) {
      check((s.mode !== "crf" || s.maxrate) && s.muxrate > (s.maxrate || s.bitrate) + (a === "none" ? 0 : s.audioRate), "Allow headroom above video and audio rates in the TS multiplex rate. Set a maximum for CRF.");
      args.push("-muxrate",s.muxrate + "k");
    }
  }
  if (hls) {
    args.push("-force_key_frames","expr:gte(t,n_forced*" + s.segment + ")","-hls_time",String(s.segment),"-hls_playlist_type","vod",
      "-hls_flags","independent_segments","-hls_segment_type",x265 ? "fmp4" : "mpegts");
    if (x265) args.push("-hls_fmp4_init_filename","output-init.mp4");
    args.push("-hls_segment_filename",x265 ? "output-%05d.m4s" : "output-%05d.ts");
  }
  // Keep these last. Archived settings can be shown for correction only if
  // every other check passed, including TS mux headroom at the requested rate.
  if ((hls || f === "ts") && a === "aac" && s.channels === 1) {
    // FFmpeg limits mono AAC to 6144 bits per 1024 samples, even on success.
    const limit = Math.floor(6 * s.audioHz / 1000);
    if (s.audioRate > limit) {
      const error = new Error("For mono AAC at " + s.audioHz + " Hz, choose " + limit + " kb/s or less.");
      error.code = "mono-aac-rate";
      throw error;
    }
  }
  // Full-range samples in ProRes MOV can reopen as limited range.
  // MXF carries the range flag separately.
  if (pro && f === "mov" && s.range === "full") {
    const error = new Error("For ProRes in MOV, choose Limited under Output range. Full range can be read as limited.");
    error.code = "prores-mov-range";
    throw error;
  }
  args.push("-f",allowed.muxer,hls ? "output.m3u8" : "output." + f);
  return args;
}
// END DELIVERY ARGS

function copiedAACFormat(audio) {
    if (!audio?.hz || ![1,2].includes(audio.channels)) return '';
    return audio.hz/1000+' kHz '+(audio.channels===1?'mono':'stereo');
}

// Round to the nearest even pixel without enlarging odd source dimensions.
function fitSoftware720({width,height}={}) {
    if (![width,height].every(n=>Number.isSafeInteger(n) && n>0))
        throw new RangeError('Cannot determine the picture size for Fit up to 720p.');
    const scale=Math.min(1,1280/width,720/height);
    const even=n=>2*Math.min(Math.floor(n/2),Math.round(n*scale/2));
    if (Math.min(even(width),even(height))<64) throw new RangeError('Fitted picture is smaller than 64 pixels.');
    return {width:even(width),height:even(height)};
}

// Pass the delivery editor's validated active values, never its command text.
// Source keeps the displayed dimensions, including phone rotation.
function deliveryQuickCopy(active,recordedAudio) {
    if (!active || typeof active!=='object' || Object.getPrototypeOf(active)!==Object.prototype ||
        Object.getOwnPropertySymbols(active).length) throw Error('Review the delivery settings first.');
    const v=Object.create(null);
    for (const [key,d] of Object.entries(Object.getOwnPropertyDescriptors(active))) {
        if (!d.enumerable || !('value' in d) || !['string','number'].includes(typeof d.value))
            throw Error('Use the delivery controls to choose settings.');
        v[key]=d.value;
    }
    const hevc=v.codec==='hevc', av1=v.codec==='av1';
    // AV1 has no profile selector. The local writer accepts Main only.
    if (av1 && !('profile' in v)) v.profile='auto';
    if (av1 && (v.container!=='mp4' || v.pixel!=='yuv420p' || v.scan!=='progressive' || v.profile!=='auto'))
        throw Error('For browser AV1, choose progressive MP4 and 8-bit 4:2:0. Use FFmpeg for 10-bit.');
    if (hevc && (v.container!=='mp4' || v.pixel!=='yuv420p' || v.scan!=='progressive' || !['main','auto'].includes(v.profile)))
        throw Error('For browser HEVC, choose MP4, progressive Main, 8-bit 4:2:0. Use FFmpeg for 10-bit.');
    if (!hevc && !av1 && (!['mp4','mov'].includes(v.container) || v.codec!=='h264' || v.pixel!=='yuv420p' || v.scan!=='progressive'))
        throw Error('For a browser copy, choose MP4 or MOV with progressive H.264, 8-bit 4:2:0.');
    if (!hevc && !av1 && !['auto','baseline','main','high'].includes(v.profile))
        throw Error('For browser H.264, choose Automatic, Baseline, Main or High.');
    const fps=v.fps && v.fps!=='source'?v.fps:undefined;
    if (fps && !['24000/1001','24','25','30000/1001','30','50','60000/1001','60'].includes(fps))
        throw Error('Choose Source or one of the available frame rates.');
    const constant=v.codec==='h264' && v.mode==='cbr';
    if ((v.mode!=='vbr' && !constant) || !/^\d{1,6}$/.test(String(v.bitrate)) || +v.bitrate<100 || +v.bitrate>20000)
        throw Error('Choose Target bitrate from 100 to 20,000 kb/s for a browser copy.');
    const sourceSize=v.size==='source';
    const fit720=v.size==='fit720' && (hevc || av1);
    if (!sourceSize && !fit720 && (typeof v.size!=='string' || !/^[1-9]\d{1,3}x[1-9]\d{1,3}$/.test(v.size)))
        throw Error('Choose Source or a valid frame size.');
    const [width,height]=sourceSize || fit720?[]:v.size.split('x').map(Number), bitrate_kbps=Number(v.bitrate);
    if (!sourceSize && !fit720 && (![width,height].every(n=>n>=64 && n<=1920 && n%2===0) || width*height>2073600))
        throw Error('Choose even dimensions from 64 to 1920, up to 2,073,600 pixels.');
    const gop=Number(v.gop);
    if (!Number.isInteger(gop) || gop<1 || gop>600) throw Error('Choose a GOP from 1 to 600 frames.');
    if (['trimStart','trimLength','cropLeft','cropRight','cropTop','cropBottom','videoIndex','audioIndex']
        .some(key=>key in v && !/^0+(?:\.0+)?$/.test(String(v[key]))))
        throw Error('Quick copy uses the whole source. Clear trim and crop and choose track 0.');
    if (v.color!=='source' || v.range!=='source')
        throw Error('Choose Source color and range for a browser copy.');
    if (!['aac','none'].includes(v.audio))
        throw Error('Choose AAC or No audio for a browser copy.');
    if (v.captions && v.captions!=='omit')
        throw Error('A separate text track needs FFmpeg. Omit the track for a browser copy.');
    const message=(av1?'AV1 Main ':hevc?'HEVC · H.265 ':'H.264 ')+v.container.toUpperCase()+(v.profile==='auto'?'':' · '+v.profile+' profile')+
        ' · '+(fit720?'Fit up to 720p':sourceSize?'Source size up to HD':width+' × '+height)+
        ' · '+bitrate_kbps+' kb/s · GOP up to '+gop+' frames · '+(fps?fps+' fps · Drop or repeat pictures. ':'Source timing. ')+
        (v.audio==='none'?'Video only.':recordedAudio==='compatible'?'The recorded AAC is compatible and will be copied.':
            recordedAudio==='absent'?'No audio track in A. This copy will be video only.':
            'Copies source AAC if present. Incompatible audio stops recording.');
    return {...(fit720?{fit720}:{}),...(fps?{fps}:{}),...(constant?{bitrateMode:'constant'}:{}),...(hevc || av1?{codec:v.codec}:{}),container:v.container,profile:v.profile,width,height,sourceSize,gop,bitrate_kbps,copyAudio:v.audio==='aac',message};
}

// The Mac saves the delivery first. Only a checked MP4 from that output enters B.
function transportReviewSize(f,codec) {
    const hevc=codec==='hevc';
    if (f?.reviewLabel!=='B playback only · MP4 review' || f.saveLabel!=='Save original MPEG-TS' ||
        !Number.isSafeInteger(f.originalSize) || f.originalSize<=0 || f.originalSize%188 ||
        (hevc?f.reviewCodec!=='hevc':codec!=='h264' || f.reviewCodec!==undefined) ||
        Object.keys(f).length!==(hevc?9:8) || f.ts!==undefined || f.hls!==undefined || f.originalTS!==undefined)
        throw Error('Invalid MPEG-TS review. B is unchanged.');
    return f.originalSize;
}
function transportReviewTicket(reply,size) {
    if (reply?.selected!==true || reply.originalSize!==size || Object.keys(reply).length!==3 ||
        typeof reply.originalTS!=='string' || !reply.originalTS.trim())
        throw Error('Could not confirm the original MPEG-TS for B.');
    return reply.originalTS;
}
function reviewDeliveryReceipt(f,kind,codec) {
    // HEVC HLS needs a playlist, output-init.mp4 and at least one media segment.
    const fragmented=kind==='hls' && codec==='hevc';
    const ts=kind==='ts', saved=f?.[kind], format=ts?'MPEG-TS':'HLS package';
    if (f?.[ts?'hls':'ts']!==undefined || typeof saved?.folder!=='string' ||
        !/^VideoBench Delivery [0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(saved.folder) ||
        saved.file!==(ts?'output.ts':'output.m3u8') || !Number.isSafeInteger(saved.files) ||
        (ts?saved.files!==1:saved.files<(fragmented?3:2)) || Object.keys(saved).length!==3)
        throw Error('Could not confirm the '+format+'. Check the destination folder. B is unchanged.');
    return 'Saved '+format+' · '+saved.folder+' · '+saved.file+(ts?'. ':' · '+saved.files+' files. ')+
        (fragmented?'HEVC fMP4 · '+(saved.files-2)+(saved.files===3?' segment. ':' segments. '):'');
}
function deliveryToBReason(s) {
    const mov=s.container==='mov', hls=s.container==='hls';
    const reviewVideo=s.codec==='h264' && s.pixel==='yuv420p' ||
        s.codec==='hevc' && ['yuv420p','yuv420p10le'].includes(s.pixel);
    if (s.container==='ts') return reviewVideo &&
        ['progressive','deinterlace'].includes(s.scan) && ['aac','none'].includes(s.audio)?'':
        'For MPEG-TS review, choose progressive or deinterlaced 4:2:0 video (H.264 8-bit or HEVC 8/10-bit) with AAC or no audio. Other formats can go to a folder.';
    if (!(mov || hls || s.container==='mp4')) return 'Use Encode to folder for this format. Choose MP4 or MOV to load B directly.';
    if (hls && !reviewVideo)
        return 'For HLS review, choose H.264 8-bit or HEVC 8/10-bit with 4:2:0. Other formats can go to a folder.';
    if (!['progressive','deinterlace'].includes(s.scan)) return 'For B, choose progressive or deinterlace. Save interlaced output to a folder.';
    if (!(s.audio==='none' || s.audio==='aac' || (mov && s.audio==='pcm')))
        return 'Choose AAC, MOV with PCM or no audio to play this copy in B.';
    if (s.codec==='av1') return s.container==='mp4' && s.pixel==='yuv420p'?'':
        'For AV1 in B choose 8-bit 4:2:0 MP4. Use Encode to folder for 10-bit AV1.';
    if (!(reviewVideo || mov && s.codec==='prores' && ['yuv422p10le','yuv444p10le'].includes(s.pixel)))
        return 'For B use H.264 8-bit 4:2:0, HEVC 4:2:0, AV1 8-bit MP4 or ProRes MOV. Other formats can go to a folder.';
    return '';
}
// Separate terminal step, after a successful encode in a new folder.
// Never append user-edited text or change the native delivery recipe.
function tsReviewArgs(codec,audio) {
    return ['ffmpeg','-nostdin','-n','-xerror','-copyts','-start_at_zero','-v','error',
        '-protocol_whitelist','file','-err_detect','explode','-threads','2','-f','mpegts','-i','output.ts',
        '-map','0:v:0',...(audio==='aac'?['-map','0:a:0?','-bsf:a','aac_adtstoasc']:['-an']),
        '-map_metadata','-1','-map_chapters','-1','-c','copy',...(codec==='hevc'?['-tag:v','hvc1']:[]),
        '-movie_timescale','90000',
        '-video_track_timescale','90000','-avoid_negative_ts','disabled','-movflags','+faststart','-f','mp4','review.mp4'];
}
function unpack(text) {
    const binary=atob(text), bytes=new Uint8Array(binary.length);
    for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
    return bytes;
}
// Use the scoring reader's checks without requiring a WebKit AV1 decoder.
// Inspect the actual AV1 payload before the one-way selection, never its proxy.
async function verifyMacAV1(file,plan,signal) {
    const [{readTrack},{av1InputValidator,inspectMovieAudio}]=await Promise.all([
        import('./engine/avc-clock.js?v=studio1815'),import('./quick-encode.js?v=studio1815')
    ]);
    return verifyAV1Payload(file,plan,signal,readTrack,av1InputValidator,inspectMovieAudio);
}
// The Mac uses this same check on the private, finished file before saving it.
async function verifyAV1Payload(file,plan,signal,readTrack,av1InputValidator,inspectMovieAudio) {
    signal.throwIfAborted();
    const track=await readTrack(file,signal,'av01');
    const {rows,config}=track;
    const {codedWidth:w,codedHeight:h}=config, long=Math.max(w,h), short=Math.min(w,h);
    if (!rows.length || rows.length>3600 || rows.at(-1).us>=120000000 ||
        long<320 || short<180 || long>1920 || short>1080 || long>4*short || w%2 || h%2 ||
        (plan.size!=='source' && plan.size!==w+'x'+h)) throw Error('AV1 review needs a short HD clip.');
    const [rate,divisor=1]=plan.fps.split('/').map(Number);
    const next=await av1InputValidator(file,track);
    const validate=next();
    const audio=await inspectMovieAudio(file,signal);
    if (plan.audio==='none' ? !audio.absent : audio.hz!==+plan.audioHz || audio.channels!==+plan.channels)
        throw Error('The requested audio was not verified.');
    // Direct copies and staged files have separate size limits.
    // Read adjacent samples together to avoid a File read per picture.
    let bytes,first;
    for (const [i,{offset,size,key,us}] of rows.entries()) {
        signal.throwIfAborted();
        if (us!==Math.round(i*divisor*1e6/rate) || size>4*1024*1024) throw Error('Unexpected AV1 frame timing or size.');
        if (!bytes || offset<first || offset+size>first+bytes.length) {
            first=offset;
            bytes=new Uint8Array(await file.slice(first,first+Math.max(1024*1024,size)).arrayBuffer());
            signal.throwIfAborted();
        }
        const data=bytes.subarray(offset-first,offset-first+size);
        if (data.length!==size) throw Error('Incomplete AV1 frame.');
        validate({type:key?'key':'delta',byteLength:size,copyTo:dest=>dest.set(data)});
    }
}

// The selected file may be a timing-verified playback copy. Bind it to
// the actual AV1 delivery and keep the combined bridge payload bounded.
function nativeDeliveryMovies(f,settings) {
    const container=['hls','ts'].includes(settings.container)?'mp4':settings.container;
    let remaining=48*1024*1024;
    function read(movie) {
        if (!Number.isSafeInteger(movie?.size) || movie.size<=0 || movie.size>remaining ||
            movie.mime!==(container==='mov'?'video/quicktime':'video/mp4') || !Number.isSafeInteger(movie.modified) ||
            typeof movie.name!=='string' || !movie.name.endsWith('.'+container) ||
            typeof movie.base64!=='string' || movie.base64.length!==4*Math.ceil(movie.size/3))
            throw Error('The Mac returned an incomplete movie. B is unchanged.');
        remaining-=movie.size;
        const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(movie.base64):unpack(movie.base64);
        if (bytes.length!==movie.size) throw Error('Incomplete output. B is unchanged.');
        return new File([bytes],movie.name,{type:movie.mime,lastModified:movie.modified});
    }
    const movie=read(f), suffix=' (AV1 playback).mp4';
    if (!movie.name.endsWith(suffix) && f.original===undefined) return {movie};
    if (settings.codec!=='av1' || !movie.name.endsWith(suffix) ||
        f.original?.name!==movie.name.slice(0,-suffix.length)+'.mp4')
        throw Error('Missing or mismatched AV1 delivery. B is unchanged.');
    return {movie,original:read(f.original)};
}
// A paused or offscreen media element can stall on iOS even when the file
// is complete. Independently decode the first sync sample from our writer.
// Use the final file's index and bytes, never a frame left over from A.
async function decodeCopyStart(file,signal,track,appleHEVC=false) {
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    const timer=setTimeout(cancel,6000);
    signal.addEventListener('abort',cancel,{once:true});
    try {
        const {readTrack,decodeWindow}=await import('./engine/avc-clock.js?v=studio1815');
        const index=await readTrack(file,controller.signal,appleHEVC);
        // The Apple bridge supplies the selected codec family. Inspect the
        // saved hvcC, require a supported player type and decode its first sync sample.
        if (appleHEVC && (track.firstVideoUs!==0 || file.type!=='video/mp4' ||
            !index.config.codec.startsWith('hvc1.') ||
            !document.createElement('video').canPlayType('video/mp4; codecs="'+index.config.codec+'"'))) return false;
        if (index.turn || index.config.codedWidth!==track.width || index.config.codedHeight!==track.height ||
            (!appleHEVC && index.config.codec!==track.codec) || index.rows.length!==track.frames ||
            !index.rows[0]?.key || index.rows[0].us!==0) return false;
        const {result}=await decodeWindow(file,index,0,1,frame=>frame.timestamp,controller.signal);
        return result.length===1 && result[0]===0;
    } catch {
        check(signal);
        return false;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
    }
}

async function openDeliveryPicture(file,signal,track,timeout,destination) {
    check(signal);
    // Use the same local Blob path as source playback. WebKit can defer
    // picture data for a detached, paused video even after reading its metadata.
    const video=document.createElement('video'), url=URL.createObjectURL(file.slice(0,file.size,file.type));
    let timer, abort;
    try {
        video.defaultMuted=video.muted=video.playsInline=true;
        video.disableRemotePlayback=video.disablePictureInPicture=true;
        video.setAttribute('aria-hidden','true');
        video.width=video.height=1;
        video.style.position='fixed';
        video.style.pointerEvents='none';
        video.style.top='50%';
        video.preload='auto';
        $('encoder-view').append(video);
        await new Promise((resolve,reject)=>{
            const ready=()=>{
                if (video.error || video.readyState<2 || !video.videoWidth || !video.videoHeight ||
                    !Number.isFinite(video.duration) || video.duration<=0) return;
                if (track && (track.width!==video.videoWidth || track.height!==video.videoHeight))
                    return reject(Error('The decoded picture size differs from the recording. '+destination+' is unchanged.'));
                resolve();
            };
            video.onloadeddata=video.onplaying=video.ondurationchange=video.onresize=ready;
            // A player can reach canplay with AAC alone after rejecting the
            // video stream. Stop at that point and keep the previous deck.
            video.oncanplay=()=>{
                if (video.readyState>=3 && !video.videoWidth && !video.videoHeight)
                    return reject(Error('The player could not decode a video track. '+destination+' is unchanged. Try H.264 MP4.'));
                ready();
            };
            video.onerror=()=>reject(Error('The player could not decode this output.'+
                (video.error?.code?' Media error '+video.error.code+'.':'')+' '+destination+' is unchanged.'+
                (track?' Try a shorter clip or a smaller picture size.':' Try H.264 MP4.')));
            timer=setTimeout(()=>{
                // Some devices advance readyState without firing loadeddata.
                if (video.error) return video.onerror();
                ready();
                reject(Error('The player timed out opening the first picture. '+destination+' is unchanged.'));
            },timeout);
            abort=()=>reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
            video.src=url;
            // A preload can read a picture without starting playback. Only
            // a user action should start the deck.
            video.load();
        });
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
        video.onloadeddata=video.oncanplay=video.onplaying=video.ondurationchange=video.onresize=video.onerror=null;
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.remove();
        URL.revokeObjectURL(url);
    }
}

function appleFileDecoder() {
    return appleSoftwareHost() &&
        (!globalThis.VideoDecoder || !globalThis.VideoFrame || !globalThis.EncodedVideoChunk);
}
function appleSoftwareHost() {
    return !desktop && typeof globalThis.webkit?.messageHandlers?.videoBenchRecord?.postMessage==='function' &&
        globalThis.videoBenchHLSZip===true &&
        !!document.querySelector('meta[name="videobench-software"][content="apple"]');
}
function catalystFileDecoder() {
    // Only the Catalyst shell installs the packet bridge.
    return appleFileDecoder() && !!globalThis.Worker && !!globalThis.WebAssembly &&
        typeof globalThis.webkit?.messageHandlers?.videoBenchAAC?.postMessage==='function';
}
function catalystAV1Available() {
    return catalystFileDecoder() && !!globalThis.crypto?.subtle;
}
// tapeSet.commit retains queued copies. Also retain a standalone local B,
// but only after verification and a final check of the selected take.
function catalystTakeGuard(input='a') {
    const sourcePlan=input==='b' && tapeSet.planTS('b',localFiles.b);
    const prior=tapeSet.forSide('b'), occupied=deckOccupied('b');
    const index=activeVariant, queue=variants.map(v=>v.file);
    const extra=()=>input!=='b' && prior && !queue.includes(prior.file) && !tapeSet.find(prior);
    function valid() {
        const now=tapeSet.forSide('b');
        return !savedB && occupied===deckOccupied('b') && (!occupied || !!prior) &&
            prior?.file===now?.file && prior?.program===now?.program && prior?.pid===now?.pid &&
            index===activeVariant && variants.length===queue.length && variants.every((v,i)=>v.file===queue[i]) &&
            (input!=='b' || sourcePlan?.valid()) && tapeSet.room(input,extra()?2:1,'b');
    }
    return {valid,keep(){
        if (!valid()) throw Error('The tape changed. B is unchanged.');
        if (extra()) tapeSet.add(prior);
    }};
}
const appleMoviePreviews=new WeakSet();
async function verifyDeliveryPicture(file,signal,track,retrying,destination='B',current) {
    if (!(file instanceof File) || !file.size) throw Error('Choose a nonempty output movie.');
    check(signal);
    if (track) {
        if (file.size!==track.bytes || file.size>64*1024*1024)
            throw Error('The recording size changed. '+destination+' is unchanged.');
        if (track.appleCodec==='av1' && destination==='B' && catalystAV1Available() &&
            file.type==='video/mp4' && track.codec?.startsWith('av01.') && typeof current==='function' &&
            track.frames>=3 && track.frames<=240 && track.av1Times?.length===track.frames) {
            if (!current()) throw Error('The decks changed.');
            retrying('Decoding the saved AV1 movie…');
            const failure='The AV1 movie or decks changed. B is unchanged.';
            let decoded=0;
            // Verify to EOF without retaining a second set of playback previews.
            await tsPreview(file,{movie:true,mime:file.type,signal,av1Times:track.av1Times,onPicture:frame=>{
                if (decoded>=track.frames || frame.width!==track.width || frame.height!==track.height ||
                    frame.assumed || frame.hlg || frame.us!==track.av1Times[decoded]) throw Error(failure);
                decoded++;
            }});
            check(signal);
            if (!current() || decoded!==track.frames) throw Error(failure);
            appleMoviePreviews.add(file);
            return file;
        }
        // WKWebView can expose WebCodecs yet stall at metadata on the saved MP4.
        // For software output fps is the verified count divided by the movie span.
        const softwareReview=track.softwareHEVC===true &&
            track.container==='mp4' && track.codec?.startsWith('hvc1.') && track.firstVideoUs===0 &&
            [track.width,track.height].every(n=>Number.isInteger(n) && n>0 && n%2===0) &&
            Math.max(track.width,track.height)<=1280 && Math.min(track.width,track.height)<=720 &&
            Number.isSafeInteger(track.frames) && track.frames>=3 && track.frames<=3600 &&
            Number.isFinite(track.fps) && track.fps>0 && track.frames/track.fps<=120 &&
            track.copiedAudio===true && track.channels===2 && track.audioPackets>0 && appleSoftwareHost();
        // This AVC review is created from the verified AV1 packet clock.
        // Use it only for solo playback. Original identity drives Save and scoring.
        const localAV1=track.av1ReviewOf instanceof File && av1Playback.get(track.av1ReviewOf)?.file===file &&
            track.codec?.startsWith('avc1.') && track.frames>=3 && track.frames<=240 && appleSoftwareHost();
        // The native receipt identifies the codec through appleCodec. It has no RFC 6381 codec string.
        const nativeAVCFromA=track.appleAVCFromA===true && track.appleCodec==='h264' &&
            !!globalThis.VideoDecoder && appleSoftwareHost();
        const nativeReview=(track.appleCodec==='h264' || track.appleCodec==='hevc') &&
            track.frames>=3 && track.frames<=3600 && track.videoEndUs>0 && track.videoEndUs<=120e6 &&
            (appleFileDecoder() || nativeAVCFromA);
        if (destination==='B' && file.type==='video/mp4' && typeof current==='function' &&
            (nativeReview || softwareReview || localAV1)) {
            if (!current()) throw Error('The decks changed.');
            retrying('Checking the saved MP4 with the local decoder…');
            const clip=await tsPreview(file,{movie:true,mime:file.type,signal});
            check(signal);
            if (!current()) throw Error('The decks changed.');
            const m=clip.metadata;
            if (!m.wholeMovie || clip.partial || clip.truncated || clip.skipped || clip.missed ||
                m.width!==track.width || m.height!==track.height || m.bytes!==track.bytes ||
                m.decoded!==track.frames || clip.samples.length!==track.frames)
                throw Error('The decoded MP4 differs from the recording. B is unchanged.');
            appleMoviePreviews.add(localAV1?track.av1ReviewOf:file);
            return file;
        }
        // Do not wait for an offscreen player, a playback permission or a
        // second media clock. Read exactly the first frame of the actual file.
        retrying('Checking the first frame without playback…');
        const appleHEVC=track.appleHEVC===true || (track.softwareHEVC===true && track.codec?.startsWith('hvc1.'));
        if ((track.codec?.startsWith('avc1.') || appleHEVC) && globalThis.VideoDecoder && globalThis.EncodedVideoChunk &&
            await decodeCopyStart(file,signal,track,appleHEVC)) {
            check(signal);
            return file;
        }
    }
    try {
        await openDeliveryPicture(file,signal,track,track?2500:15000,destination);
    } catch (error) {
        check(signal);
        if (!track) throw error;
        // A device without direct decode may need a single contiguous Blob
        // for preload. The fallback remains paused and uses the same bytes.
        retrying('Checking the saved picture in a single buffer…');
        const bytes=await file.arrayBuffer().catch(()=>null);
        check(signal);
        if (bytes?.byteLength!==file.size) throw Error('Could not reopen the recording. '+destination+' is unchanged.');
        file=new File([bytes],file.name,{type:file.type,lastModified:file.lastModified});
        await openDeliveryPicture(file,signal,track,5000,destination);
    }
    check(signal);
    return file;
}

// Apply the delivered range once, only when B accepts the output. Opening
// the picture later must not reset a newly loaded A or a user's revised cue.
function setDeliveryCues(settings) {
    $('start-a').value=String(settings?.trimStart || 0);
    $('start-b').value='0';
    setAnalysisLength(Number(settings?.trimLength)>0 ? String(settings.trimLength):'');
}

// The Mac checks the staged original before publishing. Only grant early
// access to that review file, never an ordinary or partial delivery.
function savedAV1Review(reply,plan) {
    const {videoCodec,audioCodec,width,height,size}=reply.savedB;
    const long=Math.max(width,height),short=Math.min(width,height);
    return reply.av1Review===true && reply.file==='output.mp4' && reply.files===1 &&
        videoCodec==='av1' && size<=256*1024**2 && audioCodec===(plan.audio==='none'?'':'aac') &&
        Number.isInteger(width) && Number.isInteger(height) && !(width%2 || height%2) &&
        short>=180 && short<=1080 && long>=320 && long<=1920 && long<=4*short &&
        (plan.size==='source' || plan.size===width+'x'+height);
}

// The delivery editor and the Mac runner both use the same, typed FFmpeg plan.
// Arbitrary edits to the displayed command never cross the native bridge.
// No automatic playback. The sole grant is the published native file. Only
// an explicit click lets WebKit open it, without a base64 copy of the movie.
function clearSavedTakes() {
    savedTakes=[];
    currentTake=null;
    savedTakeNumber=0;
}
function rememberSavedTake(info,folder,reviewAV1) {
    currentTake={info,folder,reviewAV1,number:++savedTakeNumber};
    savedTakes.push(currentTake);
    if (savedTakes.length>6) savedTakes.shift();
}
function rememberOriginalTake(file,token) {
    rememberSavedTake(file,'Original B',false);
    currentTake.original={file,token,stopped:!!stoppedProgramB(),variants,activeVariant,cue:$('start-b').value,
        levels:[$('range-b').value,$('crop-b').value],scan:$('scan-b').value};
}
function paintSavedTakes(disabled) {
    const menu=$('tape-take-b');
    if (quickBRecall) {
        show('takes-b',true);
        show('tape-take-b',true);
        menu.disabled=disabled;
        if (menu.dataset.last!==quickBRecall) {
            menu.dataset.last=quickBRecall;
            menu.setAttribute('aria-label','Quick ENC takes on B');
            menu.title='Quick ENC takes on B';
            menu.replaceChildren(...variants.map(({title},i)=>new Option(title,String(i))));
            menu.onchange=()=>{
                const index=menu.selectedIndex;
                menu.value=String(activeVariant);
                if (!menu.disabled) void switchVariant(index,true);
            };
        }
        menu.value=String(activeVariant);
        return;
    }
    const hidden=savedTakes.length<2;
    show('takes-b',!hidden);
    show('tape-take-b',!hidden);
    if (hidden) {
        menu.onchange=null;
        if (menu.options.length) menu.replaceChildren();
        menu.removeAttribute('title');
        delete menu.dataset.last;
        return;
    }
    menu.disabled=disabled;
    const last=String(savedTakeNumber);
    if (menu.dataset.last!==last) {
        menu.dataset.last=last;
        menu.setAttribute('aria-label','Saved versions on B for this reference');
        menu.replaceChildren(...savedTakes.map(({number,info})=>{
            const format=(info.videoCodec || 'Video').toUpperCase();
            const size=(info.size/1048576).toFixed(1);
            return new Option('B'+number+' · '+format+' · '+size+' MiB · '+info.name,String(number));
        }));
        menu.onchange=function changeSavedVersion() {
            const requested=savedTakes[menu.selectedIndex];
            const from=currentTake;
            if (!from || !requested || menu.onchange!==changeSavedVersion) return;
            menu.value=String(from.number);
            if (!menu.disabled && requested!==from) void recallSavedTake(from,requested);
        };
    }
    menu.value=String(currentTake.number);
    menu.title='Saved versions · Last six for this reference · '+currentTake.folder+' / '+currentTake.info.name;
}
async function recallSavedTake(from,to) {
    if (!from || currentTake!==from || !savedTakes.includes(to) ||
        interruptPreview(()=>recallSavedTake(from,to)) || task) return;
    const previous=to.info, source=deckId.a, destination=deckId.b;
    const selection=selected.b;
    const token=from.original ? from.original.token : from.info.token;
    const current=()=>currentTake===from && deckId.a===source && deckId.b===destination &&
        selected.b===selection && (from.original ?
            from.original.generation===destination && localFiles.b===from.original.file && files.b===from.original.file :
            from.info.token===token);
    if (!current() || !token || (from.original && previous.token!==token) ||
        (to.original && to.original.token!==token)) return;
    const job={controller:new AbortController(),background:true};
    task=job;
    sync();
    try {
        if (to.original) {
            const {file,variants:list,activeVariant:index,cue,levels,scan}=to.original;
            if (file!==previous || (index>=0 && list[index]?.file!==file)) throw Error();
            const grant=await desktop.postMessage({op:'recallOriginalB',current:token});
            if (!current() || task!==job) return;
            if (to.original.stopped ? !(grant?.selected===true && grant.transportProgram===true && grant.stoppedProgram) : grant!==true) throw Error();
            variants=list;
            activeVariant=index;
            $('variant').replaceChildren(...list.map(t=>t.option));
            $('variant').value=String(index);
            show('variant-switch',index>=0);
            deckId.b=++selectionId;
            currentTake=to;
            to.original.generation=deckId.b;
            choose('b',file,false,null,false,grant);
            $('start-b').value=cue;
            [$('range-b').value,$('crop-b').value]=levels;
            $('scan-b').value=scan;
            reset('Original B selected','Ready to play.');
            return;
        }
        const info=await desktop.postMessage({op:'recallSavedB',current:token,token:previous.token});
        if (!current() || task!==job) return;
        // Only a fresh native selection can change B. Do not reuse File
        // objects, preview pixels or scoring permission from the old selection.
        if (!info || typeof info.token!=='string' || !info.token ||
            savedTakes.some(t=>t.info.token===info.token) ||
            ['name','size','modified','videoCodec','audioCodec','width','height'].some(k=>info[k]!==previous[k]))
            throw Error();
        for (const take of savedTakes) {
            if (take.original?.token===previous.token) take.original.token=info.token;
        }
        to.info=info;
        currentTake=to;
        mountSavedB(info,to.folder,null,to.reviewAV1,true);
        queueMicrotask(()=>scoreSavedPair(info));
    } catch {
        if (current()) status('Could not reopen B'+to.number+'. Check the saved file and reference. B is unchanged.',true);
    } finally {
        if (task===job) {task=null;sync();}
    }
}
function savedMPEG2Review(info,settings) {
    const r=info.review, limit=256*1024**2;
    return info.name==='output.ts' && info.videoCodec==='mpeg2video' && info.scoreOriginal===true &&
        Number.isSafeInteger(info.size) && info.size>0 && info.size<=limit &&
        Number.isInteger(info.scoreProgram) && info.scoreProgram>0 && info.scoreProgram<=65535 &&
        Number.isInteger(info.scoreVideoPID) && info.scoreVideoPID>=32 && info.scoreVideoPID<=8186 &&
        (!settings || (info.scoreProgram===+settings.service && info.scoreVideoPID===+settings.videoPid &&
            info.audioCodec===(settings.audio==='none'?'':settings.audio))) &&
        r?.transcoded===true && r.videoCodec==='h264' && r.audioCodec===(info.audioCodec?'aac':'') &&
        r.name==='MPEG-2 (H.264 review).mp4' && Number.isSafeInteger(r.modified) &&
        Number.isSafeInteger(r.size) && r.size>0 && r.size<limit;
}

function matchesSavedFile(file,info) {
    const ms=file?.lastModified;
    return file?.name===info.name && file.size===info.size && Number.isSafeInteger(ms) &&
        (Math.abs(ms-info.modified)<=1 || ms===Math.floor(info.modified/1000)*1000);
}

async function pickMPEG2Review(actions,info,signal) {
    const open=document.createElement('button'), picker=document.createElement('input');
    open.type='button';
    open.textContent='Open H.264 review on B';
    picker.type='file';
    picker.hidden=true;
    picker.dataset.savedReview=info.token;
    actions.append(open,picker);
    open.scrollIntoView({block:'nearest'});
    try {
        return await new Promise((resolve,reject)=>{
            signal.onabort=()=>reject(signal.reason);
            open.onclick=()=>picker.click();
            picker.onchange=()=>resolve(picker.files[0]);
            picker.oncancel=()=>reject(Error('Review cancelled. B is unchanged.'));
        });
    } finally {
        signal.onabort=null;
        open.remove();
        picker.remove();
    }
}

// Only this player owns the temporary movie. Never register it as a deck File.
async function prepareMPEG2Review(file,info,signal) {
    if (!matchesSavedFile(file,info.review)) throw Error('Review file changed. B is unchanged.');
    await verifyDeliveryPicture(file,signal);
    const video=document.createElement('video'), url=URL.createObjectURL(file);
    const dispose=()=>{
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.remove();
        URL.revokeObjectURL(url);
    };
    let timer;
    try {
        video.muted=video.playsInline=true;
        video.src=url;
        await Promise.race([video.play(),new Promise((_,reject)=>{
            timer=setTimeout(reject,15000);
            signal.onabort=()=>reject(signal.reason);
        })]);
        if (video.error || !video.videoWidth || !video.videoHeight || signal.aborted) throw Error();
        video.pause();
        video.currentTime=0;
        video.muted=false;
        video.controls=true;
        video.style.cssText='width:100%;grid-column:1/-1';
        return {video,dispose};
    } catch {
        dispose();
        throw Error('Review playback unavailable. B is unchanged.');
    } finally {
        clearTimeout(timer);
        signal.onabort=null;
    }
}

function mountSavedB(info,folder,settings,reviewAV1=false,recalled=false,player=null,fromB=false) {
    clearVariants();
    deckId.b=++selectionId;
    choose('b',null,false,info);
    const partial=info.name==='partial.mp4';
    if (fromB) {
        $('start-b').value='0';
        setAnalysisLength(!partial && Number(settings.trimLength)>0?String(settings.trimLength):'');
    } else if (!recalled) setDeliveryCues(partial ? {...settings,trimLength:0} : settings);
    reset('Saved file on B','Statistics are available without playback.');
    display('name-b',info.name);
    $('name-b').title=folder+' / '+info.name;
    $('pick-b').classList.add('picked');
    const box=document.createElement('section');
    box.id='saved-b-stats';
    box.tabIndex=-1;
    box.setAttribute('aria-label','Saved file on B');
    const row=(tag,text)=>{
        const el=document.createElement(tag);
        el.textContent=text;
        box.append(el);
        return el;
    };
    const positive=n=>Number.isFinite(n) && n>0;
    const size=positive(info.width)&&positive(info.height)?info.width+'×'+info.height:'Size unknown';
    const codec=info.videoCodec==='h264'?'H.264':info.videoCodec==='mpeg2video'?'MPEG-2':
        info.videoCodec?.toUpperCase()||'Video unknown';
    const av1=info.videoCodec==='av1' && (info.name==='output.webm' || (reviewAV1 && info.name==='output.mp4'));
    const singleTS=info.name==='output.ts' && Number.isInteger(info.scoreProgram) &&
        info.scoreProgram>0 && info.scoreProgram<=65535 && Number.isInteger(info.scoreVideoPID) &&
        info.scoreVideoPID>=32 && info.scoreVideoPID<=8186 && ['h264','hevc','mpeg2video'].includes(info.videoCodec);
    const direct=info.scoreOriginal===true && Number.isSafeInteger(info.size) && info.size>0 &&
        info.size<=256*1024**2 && (av1 || singleTS);
    const silent=reviewAV1 || (direct && singleTS && info.audioCodec==='');
    const audio=info.audioCodec?.toUpperCase() || (silent?'No audio':'Audio unreported');
    if(partial)row('strong','Partial recording · Stop requested');
    row('strong',size+' · '+codec+' · '+audio);
    row('span',(info.size/1048576).toFixed(1)+' MiB · '+(positive(info.duration)?info.duration.toFixed(2)+' s':'Duration unknown'));
    row('span',positive(info.bitrate)?'File rate '+(info.bitrate/1e6).toFixed(2)+' Mb/s':'File rate unavailable');
    if (direct) {
        scoreOnlyB=info;
        vmaf.changed();
    }
    if (direct && singleTS) row('span','Program '+info.scoreProgram+' · Video PID '+info.scoreVideoPID);
    const savedNote=direct && singleTS?'VMAF uses the saved TS. Playback is optional.':
        direct?'VMAF uses the saved AV1 original. Open picture is optional.':
        info.name==='output.ts'?'Stats only · Open the saved file in MPEG-TS to inspect its program.':
        reviewAV1?'For VMAF, choose Open picture → output.mp4.':'Saved on disk · Stats only';
    const note=row('span',savedNote);
    note.setAttribute('role','status');
    const canvas=row('canvas','Still frame from the saved file');
    canvas.hidden=true;
    const still=row('button','Show still'), open=row('button','Open picture');
    still.type=open.type='button';
    still.className=open.className='key';
    const picker=row('input','');
    picker.id='saved-b-picker';
    picker.type='file';
    picker.hidden=true;
    const current=()=>savedB===info && box.isConnected;
    const review=direct && singleTS && savedMPEG2Review(info);
    if (review) {
        row('strong','H.264 review transcode of MPEG-2 TS');
        open.textContent='Download original TS';
        if (player) {
            savedReviewPlayer=player;
            box.append(player.video);
        } else {
            // Recall already selected the TS and issued a fresh picker token.
            const reopen=row('button','Open H.264 review'), input=row('input','');
            reopen.type='button';
            input.type='file';
            input.hidden=true;
            input.dataset.savedReview=info.token;
            reopen.onclick=()=>{if (current() && !task) {input.value='';input.click();}};
            input.onchange=async()=>{
                if (!current() || task || reopen.disabled) return;
                reopen.disabled=true;
                const check=savedPictureCheck=new AbortController();
                try {
                    const copy=await prepareMPEG2Review(input.files[0],info,check.signal);
                    if (!current() || task || check.signal.aborted) return copy.dispose();
                    savedReviewPlayer=copy;
                    box.append(copy.video);
                    reopen.remove();
                } catch {if (current()) note.textContent=unchanged;}
                finally {
                    if (savedPictureCheck===check) savedPictureCheck=null;
                    reopen.disabled=false;
                    input.value='';
                }
            };
        }
    }
    const unchanged=direct && singleTS?'Picture unavailable. '+savedNote:'Picture unavailable. Saved file and statistics kept.';
    still.onclick=async()=>{
        if(task||!current())return;
        still.disabled=true;
        note.textContent='Reading a still…';
        try {
            const r=await desktop.postMessage({op:'savedBStill',token:info.token});
            if (!current()) return;
            if (typeof r?.base64!=='string' || !r.base64.length || r.base64.length>2097152) throw Error();
            const image=await createImageBitmap(new Blob([Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0))],{type:'image/jpeg'}));
            try {
                if(!current()) return;
                canvas.width=image.width;
                canvas.height=image.height;
                canvas.getContext('2d').drawImage(image,0,0);
                canvas.hidden=false;
                note.textContent='Still from B · No playback';
                still.hidden=true;
            } finally {image.close();}
        } catch {if(current())note.textContent=unchanged;}
        finally {still.disabled=false;}
    };
    const clearOriginal=()=>{
        if (!scoreOnlyB || scoreOnlyB===info) return;
        scoreOnlyB=direct?info:null;
        note.textContent=savedNote;
        vmaf.changed();
        sync();
    };
    open.onclick=()=>{
        if (!current() || task || open.disabled) return;
        clearOriginal();
        picker.value='';
        picker.click();
    };
    picker.onchange=async()=>{
        const f=picker.files[0];
        if(!current() || task || open.disabled || !f)return;
        clearOriginal();
        open.disabled=true;
        note.textContent='Checking picture…';
        const picture=new AbortController();
        try {
            // WKOpenPanel can return the exact whole-second projection.
            const ms=f.lastModified;
            if (!matchesSavedFile(f,info)) throw Error();
            const original=()=>desktop.postMessage({op:'verifySavedBPicture',token:info.token,
                name:f.name,size:f.size,modified:ms});
            if (review) {
                if (await original()!==true || !current() || task) throw Error();
                note.textContent=savedNote;
                return requestDownload(info.name,f,'video/mp2t');
            }
            // Verified AV1 originals can reach native analysis while the player
            // waits for pixels. Keep the normal picture check.
            if ((f.name==='output.webm' || reviewAV1) && info.videoCodec==='av1' && f.size<=256*1024**2) {
                if (await original()!==true || task) throw Error();
                if (!current()) return;
                savedPictureCheck=picture;
                if (!direct) {
                    scoreOnlyB=f;
                    vmaf.changed();
                }
                note.textContent='Checking picture… VMAF can use the saved original now.';
                sync();
            }
            let playable=true;
            try { await verifyDeliveryPicture(f,picture.signal); }
            catch {
                if (picture.signal.aborted) {
                    if (current()) note.textContent='Saved original selected. Open picture to try playback again.';
                    return;
                }
                if (!/^output\.(mp4|mov|webm|mxf)$/.test(f.name) || f.size>256*1024**2) throw Error();
                playable=false;
            }
            if(!current())return;
            if(task)throw Error();
            // Even without a picture, require the exact current disk grant.
            // Native VMAF also rechecks the original and the report digests.
            if (await original()!==true) throw Error();
            if (picture.signal.aborted) {
                if (current()) note.textContent='Saved original selected. Open picture to try playback again.';
                return;
            }
            if(!current())return;
            if(task)throw Error();
            if (!playable) {
                // A failed preview is not a file change. Keep the operator's
                // color choice if this original was already verified above.
                if (!direct && scoreOnlyB!==f) {
                    scoreOnlyB=f;
                    vmaf.changed();
                }
                note.textContent='Playback unavailable. Try VMAF with the saved original.';
                sync();
                return;
            }
            acceptedDeliveries.add(f);
            const automatic=!!currentTake && !!localFiles.a && !fromURL.a && !hasLiveInput() &&
                /^output\.(mp4|mov|webm)$/.test(f.name) && f.size<=256*1024**2;
            select('b',[f],{savedMovie:true,automatic});
        } catch {
            if (current()) {clearOriginal();note.textContent=unchanged;}
        } finally {
            if (savedPictureCheck===picture) savedPictureCheck=null;
            if(current())open.disabled=false;
        }
    };
    $('format-b').after(box);
    sync();
    status(recalled?'B'+currentTake.number+' · '+info.name+' selected. '+(direct || info.name==='output.ts'?savedNote:'Open picture for playback or VMAF.'):
        'Saved '+info.name+' in '+folder+'. B shows file statistics. Playback is optional.');
}

function bundledTrial() {
    return !!window.webkit?.messageHandlers?.vbMobileProof &&
        !!document.querySelector('meta[name="videobench-software"][content="trial"]');
}
function encoderFeature(name,appleAvailable) {
    if (desktop) return false;
    const enabled=mode=>!!document.querySelector('meta[name="videobench-'+name+'"][content="'+mode+'"]');
    const record=globalThis.webkit?.messageHandlers?.videoBenchRecord;
    if (appleAvailable && typeof record?.postMessage==='function' && globalThis.videoBenchHLSZip===true &&
        enabled('apple')) return true;
    return (!appleAvailable && !window.webkit?.messageHandlers?.vbMobileProof && enabled('web')) ||
        ((!appleAvailable || bundledTrial()) && enabled('trial'));
}
function appleHlsReady(env,review) {
    return env.videoBenchHLSZip===true && env.isSecureContext===true &&
        typeof env.VideoEncoder?.isConfigSupported==='function' && typeof env.VideoFrame==='function' &&
        typeof env.File==='function' && typeof env.URL?.createObjectURL==='function' &&
        typeof review?.prepareDelivery==='function' &&
        !!env.document.querySelector('meta[name="videobench-local-hls"][content="apple-trial"]');
}

function browserHlsRoute(input,target) {
    return (input==='a' || input==='b') && target==='b';
}
function mountBroadcastEncoder({node,button,field,select,number,container,output,getSource,run,done,showPlan,checkPlan,refresh,guideTarget,getRoute=()=>({input:'a',output:'b'}),verifyOnly=false,fileMode=false,appleAvailable=false,transportInput=()=>false}) {
    const localTS=!desktop && !!globalThis.Worker && !!globalThis.WebAssembly &&
        !!globalThis.crypto?.subtle && !!document.querySelector('meta[name="videobench-transport"][content="e178b0de"]');
    const softwareFit=encoderFeature('software',appleAvailable);
    const localHlsEnabled=localTS && (appleAvailable?appleHlsReady(globalThis,meter):
        !!document.querySelector('meta[name="videobench-local-hls"][content="trial"]'));
    // Terminal recipes and imports require A → B. Native folder and review
    // actions from B each require explicit bridge support.
    function routeState() {
        const {input,output:target}=getRoute();
        const source=localFiles[input],destination=localFiles[target];
        return {input,target,source,destination,standard:input==='a' && target==='b',
            sourceID:typeof deckId==='undefined'?null:deckId[input],
            targetID:typeof deckId==='undefined'?null:deckId[target]};
    }
    function sameRoute(left,right=routeState()) {
        return !!left && left.input===right.input && left.target===right.target &&
            left.source===right.source && left.destination===right.destination &&
            left.sourceID===right.sourceID && left.targetID===right.targetID;
    }
    function standardRoute() {
        const {input,output}=getRoute();
        return input==='a' && output==='b';
    }
    const nativeHelp='Choose frame rate and bitrate in Mac settings. Use A → B for folder delivery from A.';
    function folderB() {
        const {input,output}=getRoute();
        if (!desktop || capabilities?.deliveryFromB!==true || input!=='b' || output!=='b' ||
            !localFiles.b || fromURL.b || droppedB || transportInput()) return false;
        if (nativePrograms.b) return !!stoppedProgramB();
        return (!playbackProxy('b') || (capabilities.deliveryFromAV1Original===true && !!originalForFolderB()) ||
             (capabilities.deliveryFromPickedAV1===true && !!pickedOriginalB())) &&
            !recordings.b && !/^VideoBench-(?:TS|HLS)-Review-/.test(localFiles.b.name) &&
            /\.(?:mp4|mov)$/i.test(localFiles.b.name);
    }
    const terminalHelp='External FFmpeg and finished-file import require A → B.';
    const route=node('p','delivery-route');
    route.id='delivery-reopen';
    route.setAttribute('role','status');
    // Describe this editor's output, independently of the Mac review copy.
    function reopenHint(plan) {
        if (edited) return 'Select Restore command to see how to reopen the planned output.';
        if (!plan) return 'Correct the settings below to see how to reopen your output.';
        if (plan.container==='hls') {
            if (plan.codec==='h264') return 'Keep output.m3u8 with its .ts segments. Load a URL requires fMP4 for HLS. '+
                'Inspect one local segment up to 256 MiB in MPEG-TS using Scan A or Scan B on an empty deck.';
            const [videoWidth,videoHeight]=plan.size.split('x').map(Number);
            const outside=plan.size!=='source' && plan.size!=='fit720' && !validSize({videoWidth,videoHeight},true);
            return 'Load a URL samples one 1–4 s fMP4 segment. Use public HTTPS, CORS and one origin for the init file and segments. '+
                'HEVC support required. Preview limit 1080p, 20 MiB.'+
                (outside?' '+videoWidth+'×'+videoHeight+' exceeds the preview limit. Try '+(videoHeight>videoWidth?'1080×1920':'1920×1080')+'.':'')+
                (+plan.segment>4?' A '+plan.segment+' s target may leave no eligible segment. Try 2 s.':'');
        }
        if (plan.container==='ts') return 'Inspect output.ts up to 256 MiB in MPEG-TS using Scan A or Scan B on an empty deck. '+
            'Keep the TS for program and PID details.';
        if (desktop && ['mxf','webm'].includes(plan.container)) {
            const kind=plan.container==='mxf'?'MXF':'WebM';
            return 'Save to file & load B shows '+kind+' statistics. Use a compatible player if the picture cannot open.';
        }
        if (plan.container==='webm') return 'Use FFmpeg to create output.webm. Select Load finished file into B if your browser supports WebM playback.';
        if (plan.container==='mxf') return 'Use a compatible player for output.mxf. This editor cannot send MXF directly to B. '+
            'Make a separate H.264 MP4 for B.';
        if (plan.container==='mov' && plan.codec==='prores') return 'Open the MOV on a deck and select Stream info to inspect its headers. '+
            'Playback requires ProRes support.';
        if (!desktop && plan.codec==='av1' && plan.container==='mp4' && plan.pixel==='yuv420p') {
            return 'For AV1 Main, use an upright progressive H.264 MP4 tagged limited-range BT.709. '+
                'This browser checks every AV1 picture before replacing B. Keep the source for analysis, captions and other tracks.';
        }
        if (!desktop && plan.codec==='hevc' && plan.container==='mp4' && plan.pixel==='yuv420p')
            return 'For HEVC Main, start with a progressive H.264 MP4 tagged limited-range BT.709. '+
                'A generated picture checks encoder color before you start. B changes only after the browser opens the HEVC picture.';
        return desktop?'Encode to B for comparison or save the full output to a folder.':
            'Output fps keeps duration by dropping or repeating pictures. HEVC and AV1 require a compatible source and browser.';
    }
    const fields=node('div','delivery-fields'), profiles=node('div','delivery-top');
    const browserAVC=desktop?{}:{fps:'source',bframes:'0'};
    const presets=[
        ['Web MP4 · H.264 · 1080p',browserAVC],
        ['HLS · H.264 · 1080p · TS segments',{container:'hls'}],
        ['HLS · HEVC · 2160p · fMP4',{container:'hls',codec:'hevc',size:'3840x2160',pixel:'yuv420p10le',bitrate:18000}],
        ['MP4 · HEVC · 10-bit',{codec:'hevc',pixel:'yuv420p10le',bitrate:5500}],
        ['MP4 · AV1',{codec:'av1',bframes:0,bitrate:4000}],
        ['WebM · VP9 · Opus',{container:'webm',codec:'vp9',audio:'opus',audioRate:128,bframes:0}],
        ['MOV · ProRes 422 HQ · PCM',{container:'mov',codec:'prores',pixel:'yuv422p10le',profile:'hq',gop:1,bframes:0,audio:'pcm',size:'source',fps:'source'}],
        ['MOV · ProRes 4444 · PCM',{container:'mov',codec:'prores',pixel:'yuv444p10le',profile:'4444',gop:1,bframes:0,audio:'pcm',size:'source',fps:'source'}],
        ['MXF · ProRes 422 · PCM',{container:'mxf',codec:'prores',profile:'standard',pixel:'yuv422p10le',gop:1,bframes:0,audio:'pcm'}],
        ['MPEG-TS · AVC · 1080i 59.94',{container:'ts',scan:'tff',mode:'cbr',bitrate:15000,gop:15,audio:'ac3',audioRate:384}],
        ['MPEG-TS · HEVC · 10-bit',{container:'ts',codec:'hevc',pixel:'yuv420p10le',bitrate:8000}],
        ['MPEG-TS · MPEG-2 · NTSC 480i',{container:'ts',codec:'mpeg2',size:'720x480',scan:'tff',bitrate:6000,gop:15,audio:'ac3'}],
        ['MPEG-TS · MPEG-2 · PAL 576i',{container:'ts',codec:'mpeg2',size:'720x576',fps:'25',scan:'tff',bitrate:6000,gop:12,audio:'mp2'}],
        // Append only. Saved tapes refer to these presets by index.
        ['QuickTime MOV · H.264 · Source',{...browserAVC,container:'mov',size:'source',fps:'source',bitrate:4000}],
        ['MP4 · H.264 · 720p',{...browserAVC,size:'1280x720',bitrate:4000}],
        ['MPEG-TS · H.264 · 1080p · AAC',{container:'ts'}],
        ['MP4 · HEVC · 8-bit · Source',{codec:'hevc',profile:'main',size:'source',fps:'source',bframes:0,bitrate:4000}],
        ['MP4 · AV1 · 8-bit · Source',{codec:'av1',size:'source',fps:'source',bframes:0,bitrate:4000}]
    ];
    // Keep saved preset 15 and the ordinary terminal recipe stable. Only the
    // local writer needs the browser timing and the fixed program number.
    if (localTS) Object.assign(presets[15][1],browserAVC,{service:101});
    if (localHlsEnabled) Object.assign(presets[1][1],browserAVC);
    // Only the two 8-bit MP4 presets. Saved tapes restore their own size.
    if (softwareFit) for (const index of [16,17]) {
        presets[index][0]=presets[index][0].replace('Source','Fit up to 720p');
        presets[index][1].size='fit720';
    }
    // Preserve the old web slot for tapes that store selectedIndex.
    if (!desktop) {
        presets[17][0]+=' · Source fps';
        presets[17][1].pixel='yuv420p';
        presets[4]=presets[17];
    }
    const choose=select(profiles,'Delivery preset',presets.map(([text],i)=>[String(i),text]));
    if (!desktop) choose.options[4].hidden=choose.options[4].disabled=true;
    choose.id='delivery-preset';
    choose.setAttribute('aria-describedby',route.id);
    // No selected preset until an explicit choice. Selecting the first one
    // must dispatch change too, even on a fresh tape.
    const placeholder=new Option('Choose a preset…','');
    placeholder.disabled=true;
    choose.append(placeholder);
    const reset=button('Reset preset');
    profiles.append(reset);
    const controls={}, defaults={}, panels={};
    function group(id,name,open=false) {
        const box=node('details'), grid=node('div','encoder-fields');
        box.id='delivery-'+id;
        box.open=open;
        const header=node('summary','',name);
        const paths={
            format:'M2 4h16v12H2z M8 7l5 3-5 3z',
            mux:'M2 3h6v5H2z M12 12h6v5h-6z M2 14h6 M5 11v6 M11 5h4v4',
            sound:'M2 9v2 M6 5v10 M10 2v16 M14 7v6 M18 4v12',
            coding:'M2 4h4v12H2z M8 8h4v8H8z M14 6h4v10h-4z',
            picture:'M7 3H3v4 M13 3h4v4 M7 17H3v-4 M13 17h4v-4 M7 7h6v6H7z'
        };
        const ns='http://www.w3.org/2000/svg',icon=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
        icon.setAttribute('aria-hidden','true');
        icon.setAttribute('viewBox','0 0 20 20');
        path.setAttribute('d',paths[id]);
        icon.append(path);
        header.prepend(icon);
        box.append(header,grid);
        fields.append(box);
        panels[id]=box;
        return grid;
    }
    function option(box,key,title,initial,items) {
        const c=select(box,title,items);
        c.id='out-'+key;
        defaults[key]=String(initial);
        return controls[key]=c;
    }
    function scalar(box,key,title,initial,min,max,step=1) {
        const c=number(box,title,min,max,initial);
        c.id='out-'+key;
        c.step=String(step);
        if (step<1) c.inputMode='decimal';
        defaults[key]=String(initial);
        return controls[key]=c;
    }
    const format=group('format','Format & video',true);
    const wrapper=option(format,'container','Output format','mp4',[['mp4','MP4'],['hls','HLS'],['mov','QuickTime MOV'],['ts','MPEG-TS'],['mxf','MXF'],['webm','WebM']]);
    const codec=option(format,'codec','Video encoder','h264',[['h264','H.264 / AVC'],['hevc','H.265 / HEVC'],['mpeg2','MPEG-2'],['prores','ProRes'],['av1','AV1'],['vp9','VP9']]);
    const profile=option(format,'profile','Profile','auto',[['auto','Automatic'],['baseline','Baseline'],['main','Main'],['high','High'],['high10','High 10'],['high422','High 4:2:2'],['high444','High 4:4:4'],['main10','Main 10'],['main422-10','Main 4:2:2 10'],['main444-8','Main 4:4:4 8'],['main444-10','Main 4:4:4 10'],['lt','422 LT'],['standard','422 Standard'],['hq','422 HQ'],['4444','4444']]);
    const pixel=option(format,'pixel','Encoder input','yuv420p',[['yuv420p','4:2:0 · 8-bit'],['yuv420p10le','4:2:0 · 10-bit'],['yuv422p','4:2:2 · 8-bit'],['yuv422p10le','4:2:2 · 10-bit'],['yuv444p','4:4:4 · 8-bit'],['yuv444p10le','4:4:4 · 10-bit']]);
    const size=option(format,'size','Frame size','1920x1080',[['source','Source'],'7680x4320','4096x2160','3840x2160','2560x1440','1920x1080','1440x1080','1280x720','1080x1920','720x1280','960x540','854x480','720x576','720x480','640x480','640x360','352x288',['custom','Custom…']]);
    if (softwareFit) size.add(new Option('Fit up to 720p (HEVC or AV1)','fit720'),1);
    scalar(format,'width','Width',1920,64,7680,2);
    scalar(format,'height','Height',1080,64,7680,2);
    option(format,'fps','Output fps','30000/1001',[['source','Source'],['24000/1001','23.976'],24,25,['30000/1001','29.97'],30,50,['60000/1001','59.94'],60]);
    option(format,'scan','Fields','progressive',[['progressive','Progressive'],['tff','Top first · TFF'],['bff','Bottom first · BFF'],['deinterlace','Deinterlace']]);
    const mode=option(format,'mode','Rate control','vbr',[['vbr','Target bitrate'],['cbr','Constant bitrate'],['crf','Constant quality']]);
    scalar(format,'bitrate','Video kb/s',8000,100,200000);
    scalar(format,'crf','Quality · CRF',23,0,51);
    panels.format.append(node('p','','Progressive removes flagged interlace. Deinterlace forces field processing. ProRes 4444 can decode to 12-bit from 10-bit input.'));
    const stream=group('mux','Transport & segments',true);
    scalar(stream,'segment','Segment seconds',6,1,30);
    scalar(stream,'service','Service ID',1,1,65535);
    scalar(stream,'videoPid','Video PID',256,32,8186);
    scalar(stream,'audioPid','Audio PID',257,32,8186);
    scalar(stream,'muxrate','Multiplex kb/s · 0 auto',0,0,500000);
    const transportKeys='transportId networkId tableVersion pmtPid pcrPeriod patPeriod sdtPeriod';
    scalar(stream,'transportId','Transport stream ID',1,1,65535);
    scalar(stream,'networkId','Original network ID',65281,1,65535);
    scalar(stream,'tableVersion','Tables version',0,0,31);
    scalar(stream,'pmtPid','PMT PID · 0 auto',0,0,8186);
    scalar(stream,'pcrPeriod','PCR ms · 0 auto',0,0,1000);
    scalar(stream,'patPeriod','PAT/PMT ms · 0 auto',0,0,10000);
    scalar(stream,'sdtPeriod','SDT ms · 0 auto',0,0,10000);
    const timingHelp=node('p','','Set intervals in milliseconds. Allow mux headroom for repeated tables and check actual timing in output.ts.');
    panels.mux.append(timingHelp);
    const audio=group('sound','Audio & track selection');
    const sound=option(audio,'audio','Audio encoder','aac',[['aac','AAC'],['mp2','MPEG Layer II'],['ac3','Dolby AC-3'],['pcm','PCM'],['opus','Opus'],['none','No audio']]);
    scalar(audio,'audioRate','Audio kb/s',192,32,512);
    option(audio,'audioHz','Sample rate (Hz)',48000,[44100,48000,96000]);
    option(audio,'channels','Channels',2,[['1','Mono'],['2','Stereo'],['6','5.1']]);
    scalar(audio,'videoIndex','Video track · from 0',0,0,255);
    scalar(audio,'audioIndex','Audio track · from 0',0,0,255);
    option(audio,'captions','Separate captions','omit',[['omit','Omit'],['text','Require first text track']]);
    panels.sound.append(node('p','','MP4 and MOV can convert the first subtitle track to timed text on an untrimmed movie. Image subtitles, embedded captions and teletext require separate checks.'));
    const coding=group('coding','GOP, prediction & buffer');
    scalar(coding,'gop','GOP (frames)',60,1,600);
    const keyInterval=n=>+n===1?'every frame':'every '+n+' frames';
    const keyPlacement=option(coding,'keyPlacement','Key placement','target',
        [['target','Encoder target'],['force','Force at intervals']]);
    const keyHelp=node('p');
    keyHelp.id='delivery-key-help';
    keyPlacement.setAttribute('aria-describedby',keyHelp.id);
    panels.coding.append(keyHelp);
    scalar(coding,'bframes','B-frames',2,0,8);
    scalar(coding,'refs','References · 0 auto',0,0,16);
    scalar(coding,'lookahead','Lookahead · 0 auto',0,0,250);
    scalar(coding,'sceneThreshold','Scene cut · 0 auto',0,0,100);
    scalar(coding,'maxrate','Peak kb/s · 0 auto',0,0,400000);
    scalar(coding,'bufsize','VBV kbit · 0 auto',0,0,800000);
    option(coding,'speed','Encoder speed','medium','ultrafast superfast veryfast faster fast medium slow slower veryslow'.split(' '));
    option(coding,'tune','Tune','none','none film animation grain fastdecode zerolatency psnr ssim'.split(' '));
    scalar(coding,'avSpeed','CPU used',6,0,8);
    const geom=group('picture','Scaling, color & trim');
    option(geom,'scaler','Scale filter','lanczos',['lanczos','bicubic','bilinear','area']);
    option(geom,'range','Output range','source',[['source','Source'],['limited','Limited'],['full','Full']]);
    option(geom,'color','Color tags only','source',[['source','Source'],['bt709','BT.709'],['bt601-pal','BT.601 PAL'],['bt601-ntsc','BT.601 NTSC'],['bt2020-pq','BT.2020 PQ'],['bt2020-hlg','BT.2020 HLG']]);
    for(const edge of ['Top','Bottom','Left','Right'])scalar(geom,'crop'+edge,'Crop '+edge.toLowerCase()+' (px)',0,0,7680,2);
    scalar(geom,'trimStart','Start (s)',0,0,86400,.001);
    scalar(geom,'trimLength','Length (s) · 0 to end',0,0,86400,.001);
    panels.picture.append(node('p','','Color tags describe the signal. Use matching source material. Changing tags alone cannot convert SDR to HDR.'));
    const ffmpegOnly=new Set(['keyPlacement','audioRate','audioHz','channels','bframes','refs',
        'lookahead','sceneThreshold','maxrate','bufsize','speed','tune','scaler','avSpeed','captions']);
    if (!desktop) {
        // Identify options that only the full FFmpeg recipe can express.
        for (const key of ffmpegOnly) controls[key].parentElement.classList.add('ffmpeg-only');
    }
    const message=node('output','delivery-check'), preview=node('details','delivery-expert');
    message.id='delivery-check';
    message.setAttribute('role','status');
    const command=node('textarea');
    command.id='delivery-command';
    command.spellcheck=false;
    command.rows=7;
    command.setAttribute('aria-label','Editable FFmpeg command for a terminal');
    const rebuild=button('Restore command');
    const reviewTS=node('input');
    reviewTS.type='checkbox';
    reviewTS.id='delivery-ts-review';
    const reviewOption=node('label','delivery-remember','Also copy the streams from output.ts into review.mp4 for B. No re-encoding.');
    reviewOption.prepend(reviewTS);
    reviewTS.onchange=()=>build();
    const av1Review=node('input'), av1Hint=node('span');
    av1Review.type='checkbox';
    av1Review.id='delivery-av1-review';
    const av1Option=node('label','delivery-remember');
    av1Option.hidden=true;
    av1Option.append(av1Review,av1Hint);
    av1Review.onchange=()=>{ planRevision++; sync(); };
    // A terminal command can be reused on a different input. Keep this
    // opt-in tied to a single file and track, outside reusable presets.
    const useLanguage=node('input'), languageNote=node('span');
    useLanguage.type='checkbox';
    useLanguage.id='delivery-use-language';
    useLanguage.onchange=()=>build();
    const languageOption=node('label','delivery-remember'), trackNote=node('p','delivery-route');
    trackNote.id='delivery-track-list';
    trackNote.hidden=true;
    // Never attach an A-only terminal recipe to a different route.
    // The original recording and the isolated preview can have different
    // stream orders. Output PID fields do not bind an input program.
    function terminalHold() {
        if (verifyOnly) return '';
        if (!standardRoute()) return desktop && !folderB()?nativeHelp:terminalHelp;
        if (!transportInput()) return '';
        const r=recordings.a;
        const selected=r?.video && r.video===localFiles.a && r.selection?.file===r.file && r.selection;
        const input=selected?'Program '+selected.program+' · Video PID '+selected.pid:'MPEG-TS on A';
        return input+'. Terminal commands are unavailable for all original TS files, even with one program. '+
            'Track numbers can select the wrong picture or sound. Open a verified MP4 or MOV on A to copy or save a command.';
    }
    const audioStatus=node('p','delivery-route');
    audioStatus.id='delivery-audio-status';
    audioStatus.setAttribute('role','status');
    audioStatus.hidden=true;
    output.append(audioStatus);
    languageOption.append(useLanguage,languageNote);
    languageOption.hidden=true;
    // Inspect the original local movie only. A playback copy or selected TS
    // program can have a different track order from the native input.
    const macTracks=node('p','delivery-route');
    macTracks.id='delivery-mac-tracks';
    macTracks.hidden=true;
    macTracks.setAttribute('role','status');
    if (desktop) output.append(macTracks);
    let movieRead;
    function describeMacAudio(state,fromB) {
        const {input}=state;
        // The native picker confirms the copy has the original audio order and labels.
        const source=fromB && playbackProxy('b') && !pickedOriginalB()?originalForFolderB():state.source;
        const file=active && !edited && !verifyOnly && (state.standard || fromB) &&
            source instanceof File && /\.(mp4|mov)$/i.test(source.name) && getSource() &&
            !transportInput() && (!recordings[input] || (fromB && stoppedProgramB())) && (fromB || !playbackProxy(input)) &&
            !/^VideoBench-(?:TS|HLS)-Review-/.test(source.name)?source:null;
        if (file!==(movieRead?.file??null)) {
            movieRead?.control.abort();
            movieRead=null;
            if (file) {
                const control=new AbortController();
                const read=movieRead={file,control};
                import('./quick-encode.js?v=studio1815').then(({movieAudioLanguages})=>
                    movieAudioLanguages(file,control.signal)).catch(()=>null).then(tags=>{
                    if (read!==movieRead || !sameRoute(state)) return;
                    read.tags=tags;
                    sync();
                });
            }
        }
        const side=input.toUpperCase();
        let note='',block='';
        if (movieRead) {
            const {tags}=movieRead;
            const index=Number(active.audioIndex);
            const off=active.audio==='none';
            if (tags===undefined) {
                note='Checking audio tracks on '+side+'…';
                if (!off) block=note;
            } else if (!tags) {
                note=off?'No audio requested.':'Cannot read track labels on '+side+'. Check audio track '+index+' before export.';
            } else if (!off && index>=tags.length && index!==0) {
                block=note=side+' has no audio track '+index+'. Choose an available track or No audio.';
            } else if (!tags.length) note=side+' has no audio tracks. Video only.';
            else {
                const label=i=>i+' · '+(tags[i] || 'unknown');
                const omitted=tags.flatMap((_,i)=>off || i!==index?[label(i)]:[]);
                note=side+' → '+(off?'No audio':'Audio '+label(index))+'.'+
                    (omitted.length?' Omits '+omitted.join(', ')+'.':'');
            }
        }
        macTracks.hidden=!note;
        if (macTracks.textContent!==note) macTracks.textContent=note;
        return block;
    }
    let languageRead;
    function languageFile(plan) {
        return !desktop && !verifyOnly && !terminalHold() && plan && ['ts','hls'].includes(plan.container) &&
            plan.audio!=='none' && localFiles.a instanceof File && getSource()?localFiles.a:null;
    }
    function updateLanguage() {
        const file=languageFile(active);
        if (file!==(languageRead?.file??null)) {
            const rebuild=useLanguage.checked && !edited;
            useLanguage.checked=false;
            languageRead?.control.abort();
            languageRead=null;
            if (file) {
                const control=new AbortController();
                const read=languageRead={file,control};
                import('./quick-encode.js?v=studio1815').then(({movieAudioLanguages})=>
                    movieAudioLanguages(file,control.signal)).catch(()=>null).then(tags=>{
                    if (read!==languageRead || !standardRoute() || file!==localFiles.a) return;
                    read.tags=tags;
                    updateLanguage();
                });
            }
            if (rebuild) return build();
        }
        const index=Number(active?.audioIndex);
        if (languageRead && index!==languageRead.index) {
            languageRead.index=index;
            useLanguage.checked=false;
        }
        const tags=languageRead?.tags, tag=tags?.[index];
        // An empty list is a completed inspection. A failed read says nothing
        // about whether the source has audio or which tracks would be omitted.
        let status=terminalHold();
        if (languageRead && !edited) {
            if (tags===undefined) status='Checking audio tracks on A. Wait for the result before using this command with A.';
            else if (tags===null) status='Could not check audio on A. Verify track '+index+' and any omitted tracks before running the command.';
            else if (!tags.length && index===0) status='A has no audio tracks. This command will produce video only with A.';
            else if (index>=tags.length) status='A has no audio track '+index+'. This command will fail with A. Check Audio & track selection.';
            else if (tags.length===1 && !tag) status='A has one audio track. Its language is unknown.';
        }
        const folded=!container.closest('details')?.open || (!desktop && !external.open);
        trackNote.hidden=folded || edited || !(tags?.length>1);
        if (!edited && tags?.length>1) {
            const omitted=tags.flatMap((v,i)=>i===index?[]:[i+' · '+(v || 'unknown')]);
            const hint=index>=tags.length?'A has no audio track '+index+'. Check Audio & track selection.':
                'For A, this command keeps audio '+index+' · '+(tag || 'unknown')+'. Omits '+omitted.join(', ')+'.';
            if (trackNote.textContent!==hint) trackNote.textContent=hint;
            if (!status && folded) status=hint;
        }
        audioStatus.hidden=!status;
        if (audioStatus.textContent!==status) audioStatus.textContent=status;
        languageOption.hidden=!tag || edited;
        if (tag) {
            const hint='Keep '+tag+' from A · audio track '+index+' in this command only. Use the same file for input.mov.';
            if (languageNote.textContent!==hint) languageNote.textContent=hint;
        }
    }
    function labelCommand(args,plan) {
        if (!useLanguage.checked || !languageRead || languageRead.file!==languageFile(plan) ||
            languageRead.index!==Number(plan.audioIndex)) return args;
        const tag=languageRead.tags?.[languageRead.index];
        if (typeof tag!=='string' || !/^[a-z]{3}$/.test(tag)) throw Error('Check the language on the selected audio track.');
        // The chosen track must exist, including when its ordinal is zero.
        const optional=args.indexOf('0:a:0?');
        if (optional>=0) args[optional]='0:a:0';
        args.splice(-1,0,'-map_metadata:s','-1','-metadata:s:a:0','language='+tag);
        return args;
    }
    preview.append(node('summary','','Expert · Edit FFmpeg command'),node('p','','Change any FFmpeg option for use in a terminal. Edits apply to the copied command only. Changing a control rebuilds it.'),command,rebuild);
    const bar=node('div','delivery-actions'), copy=button('Copy command'), save=button('Save command'), render=button('Encode to folder…');
    render.id='delivery-render';
    render.setAttribute('aria-describedby','delivery-support delivery-reopen delivery-feedback');
    render.hidden=!desktop;
    copy.id='delivery-copy-command';
    save.id='delivery-save-command';
    for (const action of [copy,save]) action.setAttribute('aria-describedby',audioStatus.id);
    const feedback=node('p','delivery-feedback');
    feedback.id='delivery-feedback';
    feedback.setAttribute('role','status');

    const toB=button('Encode A → B'),loadB=button('Load finished file into B…');
    const destination=node('div','delivery-b'), why=node('p'), picker=node('input');
    toB.id='delivery-to-b';
    why.id='delivery-b-help';
    const toBHelp=why.id+' encoder-preflight encoder-ts-notice';
    toB.setAttribute('aria-describedby',toBHelp);
    loadB.id='delivery-import';
    picker.type='file';
    picker.id='delivery-output-file';
    picker.accept='.mp4,.mov,.m4v,.webm';
    loadB.hidden=!!desktop;
    picker.hidden=true;
    const fitB=button(desktop?'Use H.264 defaults for B':'Apply browser defaults');
    fitB.id='delivery-fit-b';
    fitB.hidden=true;
    const adjust=button('');
    adjust.id='delivery-adjust';
    adjust.hidden=true;
    const destinations=node('div','record-targets');
    let pending=false;
    const diskDefault='Save in a new folder. Replace B with file statistics, even without playback. The temporary 48 MiB limit does not apply.';
    const fileB=button('Save to file & load B…'), diskHelp=node('p','record-handoff',diskDefault);
    const av1FileAdvice=()=>desktop && active?.codec==='av1' && av1Review.checked && !av1Option.hidden &&
        capabilities?.av1ReviewFileB===true && standardRoute() && sameRoute(boundRoute) &&
        !fileB.hidden && !fileB.disabled && !edited && getSource() ?
        'For larger AV1 reviews, choose “'+fileB.textContent+'” to load file statistics in B. Playback depends on the decoder.':'';
    fileB.id='delivery-file-b';
    diskHelp.id='delivery-file-help';
    fileB.setAttribute('aria-describedby','delivery-file-help delivery-feedback');
    fileB.hidden=diskHelp.hidden=true;
    const transportB=button('Encode H.264 TS + review on B');
    transportB.id='delivery-transport-b';
    destinations.append(toB,fileB,fitB,adjust);
    destination.append(why,destinations,diskHelp);
    bar.append(render,loadB,picker,copy,save);
    feedback.setAttribute('role','status');
    const support=node('div','delivery-support'), availability=node('output'), probe=button('Check again');
    availability.id='delivery-support';
    availability.setAttribute('role','status');
    probe.id='delivery-recheck';
    support.hidden=!desktop;
    support.append(availability,probe);
    const remember=node('input');
    remember.type='checkbox';
    remember.checked=true;
    remember.id='delivery-remember';
    const keep=node('label','delivery-remember','Keep these settings with my next tape. Terminal edits stay out.');
    keep.prepend(remember);
    // Search never edits the validated plan or dispatches changes to its controls.
    const finder=node('div','delivery-finder');
    const query=node('input'), hits=node('div','delivery-hits'), count=node('span');
    query.id='delivery-search';
    query.type='search';
    query.placeholder='Find a setting · GOP, audio, -pix_fmt…';
    query.setAttribute('aria-label','Find an encoder setting');
    query.autocomplete='off';
    count.setAttribute('role','status');
    hits.id='delivery-hits';
    query.setAttribute('aria-controls',hits.id);
    finder.append(query,count,hits);
    const aliases={
        container:'format muxer -f',codec:'codec -c:v libx264 libx265',pixel:'pixel format -pix_fmt bit depth chroma',
        captions:'subtitle text track -c:s mov_text',
        size:'resolution scale dimensions',fps:'frame rate framerate -r',scan:'interlace deinterlace field order',
        mode:'bitrate crf vbr cbr',bitrate:'bitrate -b:v',segment:'hls_time length',service:'mpegts_service_id program',
        transportId:'mpegts_transport_stream_id tsid',networkId:'mpegts_original_network_id onid',tableVersion:'tables_version PSI',
        pmtPid:'mpegts_pmt_start_pid program map',pcrPeriod:'pcr_period clock reference interval',
        patPeriod:'pat_period program association map interval',sdtPeriod:'sdt_period service description interval',
        videoPid:'streamid',audioPid:'streamid',audio:'codec -c:a',audioRate:'bitrate -b:a',audioHz:'frequency -ar',
        channels:'layout -ac',audioIndex:'map',videoIndex:'map',gop:'keyframe interval group of pictures -g',
        keyPlacement:'mpeg2 gop keyframes -force_key_frames',bframes:'-bf',refs:'-refs',lookahead:'rc-lookahead',sceneThreshold:'sc_threshold',maxrate:'maxrate bitrate',
        bufsize:'buffer bufsize',speed:'preset',avSpeed:'cpu-used',scaler:'resampling interpolation',color:'primaries transfer matrix',
        trimStart:'seek -ss',trimLength:'duration -t'
    };
    function refreshSearch() {
        const terms=query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
        hits.replaceChildren();
        count.textContent='';
        if (!terms.length) return;
        const matches=[];
        for (const [key,input] of Object.entries(controls)) {
            const group=input.closest('details');
            const title=input.getAttribute('aria-label');
            const values=input.options?[...input.options].map(o=>o.value+' '+o.text).join(' '):'';
            const hint=(title+' '+key+' '+(aliases[key]||'')+' '+values).toLowerCase();
            if (!terms.every(term=>hint.includes(term))) continue;
            let jump=input, reason='';
            if (group.hidden || input.parentElement.hidden) {
                if (['width','height'].includes(key)) [jump,reason]=[size,'Choose Custom size'];
                else if (key==='keyPlacement') [jump,reason]=[wrapper,'Choose MPEG-TS and MPEG-2'];
                else if (key==='segment') [jump,reason]=[wrapper,'Choose HLS'];
                else if (group===panels.mux && (key!=='audioPid' || wrapper.value!=='ts'))
                    [jump,reason]=[wrapper,'Choose MPEG-TS'];
                else if (key==='captions') [jump,reason]=[wrapper,'Choose MP4 or MOV'];
                else if (group===panels.sound || group===terminalGroups.sound || key==='audioPid') [jump,reason]=[sound,'Select compatible audio'];
                else if (key==='crf' && !mode.parentElement.hidden && [...mode.options].some(o=>o.value==='crf' && !o.disabled))
                    [jump,reason]=[mode,'Choose Constant quality'];
                else if(key==='bitrate' && !mode.parentElement.hidden) [jump,reason]=[mode,'Choose a bitrate mode'];
                else [jump,reason]=[codec,'Choose a compatible encoder'];
            }
            const option=button(title+' · '+(reason || group.querySelector('summary').textContent));
            option.onclick=()=>{
                jump.closest('details').open=true;
                query.value='';
                refreshSearch();
                jump.focus();
                jump.scrollIntoView({block:'center'});
            };
            matches.push({option,reason});
        }
        matches.sort((a,b)=>Number(!!a.reason)-Number(!!b.reason));
        count.textContent=matches.length?matches.length+(matches.length===1?' setting':' settings'):'No setting found. Try a codec or FFmpeg option.';
        hits.append(...matches.map(m=>m.option));
    }
    query.oninput=refreshSearch;
    query.onkeydown=e=>{
        if (e.key==='Enter') {e.preventDefault();hits.firstElementChild?.click();}
        if (e.key==='Escape' && query.value) {e.preventDefault();query.value='';refreshSearch();}
    };
    container.append(route,profiles,support,finder,fields,message,trackNote,languageOption,reviewOption,keep,preview);
    if (desktop) fields.before(av1Option);
    const hevcPackaging=localTS && encoderFeature('private-hevc',appleAvailable);
    const hevcOption=node('div'), hevcMP4=node('input'), hevcTS=node('input'), hevcHLS=node('input');
    if (hevcPackaging) {
        hevcOption.hidden=true;
        hevcOption.setAttribute('role','radiogroup');
        hevcOption.setAttribute('aria-label','HEVC output · MP4 review on B');
        for (const [choice,id,title] of [
            [hevcMP4,'mp4','MP4 only (default)'],
            [hevcTS,'ts','HEVC TS · Save original TS · Review MP4 on B'],
            [hevcHLS,'hls','HEVC HLS (fMP4) · Save ZIP · Review MP4 on B']
        ]) {
            const label=node('label','delivery-remember');
            choice.type='radio';
            choice.name='private-hevc-output';
            choice.id='private-hevc-'+id;
            choice.checked=choice===hevcMP4;
            choice.onchange=()=>{planRevision++;sync();};
            label.append(choice,title);
            hevcOption.append(label);
        }
        fields.before(hevcOption);
    }
    // Keep the primary destination within reach even when the settings are long.
    const scope=node('p','delivery-feedback');
    scope.id='delivery-service-scope';
    scope.hidden=true;
    if (desktop) {
        for (const control of [render,fileB,controls.audioIndex]) {
            const ids=control.getAttribute('aria-describedby');
            control.setAttribute('aria-describedby',[ids,macTracks.id].filter(Boolean).join(' '));
        }
    }
    const serviceActions=[render,fileB,copy,save].map(control=>[control,control.getAttribute('aria-describedby')]);
    output.append(scope,bar,feedback);
    // A single recipe drives both views. Opening the terminal section never
    // edits a value or starts an encode. The Mac has its own capability check.
    const external=node('details','delivery-terminal'), localGuide=node('p','delivery-local-info');
    external.id='delivery-external';
    localGuide.id='delivery-local-guide';
    const soundLabel=sound.parentElement.firstChild;
    const localMenus=[choose,wrapper,codec,profile,pixel,size,controls.fps,mode,sound];
    const terminalFields=node('div','delivery-fields'), terminalGroups={};
    if (!desktop && !verifyOnly) {
        const title=node('summary','','External FFmpeg · formats, settings and command');
        const note=node('p','','More formats are now available above. Run the command separately on a computer with FFmpeg. This editor does not run the command or send your file.');
        external.append(title,note,finder,terminalFields,trackNote,languageOption,reviewOption,message,preview,bar);
        container.append(external);
        profiles.after(localGuide);
        // Put the output, size, timing and bitrate in the first rows of ENC.
        // Keep the same inputs in both the browser recipe and the command.
        const core=[wrapper,codec,size,controls.fps,mode,controls.bitrate];
        format.prepend(...core.map(control=>control.parentElement));
        for (const menu of localMenus) {
            const ids=menu.getAttribute('aria-describedby');
            menu.setAttribute('aria-describedby',[ids,localGuide.id].filter(Boolean).join(' '));
        }
        // Keep each real input and its original field label. Only the
        // owning group changes. Preserve visibility rules during validation.
        const localControls=new Set([...localMenus,controls.width,controls.height,controls.bitrate,controls.gop]);
        panels.format.open=panels.sound.open=panels.coding.open=true;
        for (const [id,caption] of [['format','Fields & quality'],['sound','Audio conversion, tracks & subtitles'],['coding','Prediction, speed & buffer']]) {
            const box=terminalGroups[id]=node('details'), grid=node('div','encoder-fields');
            box.append(node('summary','',caption),grid);
            for (const control of panels[id].querySelectorAll('select,input'))
                if (!localControls.has(control)) grid.append(control.parentElement);
            const note=panels[id].querySelector('p');
            if (note) box.append(note);
            box.id='delivery-external-'+id;
            terminalFields.append(box);
        }
        terminalFields.append(panels.mux,panels.picture);
        panels.sound.querySelector('summary').lastChild.textContent='Audio';
        panels.coding.querySelector('summary').lastChild.textContent='Keyframe interval';
        external.ontoggle=()=>{
            if (!external.isConnected) return;
            // Opening a disclosure must update the available options even
            // while a finished take owns the receipt and Save control.
            if (!done.hidden && !pending) describeDelivery(terminalHold(),lastCheck);
            else sync();
        };
    }
    const dock=node('div','delivery-output record-dock');
    dock.append(destination);
    output.after(dock);
    dock.hidden=true;
    const {containers}=deliveryArgs({},true);
    function restrict(menu,allowed) {
        for (const o of menu.options) {
            o.hidden=o.disabled=!allowed.includes(o.value);
            if (!desktop && !verifyOnly) o.toggleAttribute('data-incompatible',o.disabled);
        }
        if(!allowed.includes(menu.value)) menu.value=allowed[0];
    }
    function visible(show,names) {
        for(const key of names.split(' ')) controls[key].parentElement.hidden=!show;
    }
    let active=null,edited=false,visited=false,requirements=null;
    let capabilities=null,checking=false,attempted=false;
    function originalMovieB() {
        return folderB() && !nativePrograms.b && !savedB && !playbackProxy('b') &&
            !/^VideoBench-B-/.test(localFiles.b.name) && !localFiles.b.name.endsWith(' (AV1 playback).mp4');
    }
    function fileBPlan(plan) {
        return plan?.container==='mp4' && ['h264','hevc','av1'].includes(plan.codec) ||
            plan?.container==='ts' && plan.codec==='mpeg2';
    }
    function originalFileHold(plan) {
        if (!fileBPlan(plan)) return 'Choose H.264, HEVC or AV1 MP4, or MPEG-2 TS.';
        if (capabilities?.originalFileBVersion!==1) return 'This Mac version cannot save B as a new B take.';
        const stopped=folderB() && nativePrograms.b && stoppedProgramB();
        if (stopped && (plan.codec!=='h264' || plan.container!=='mp4')) return 'Choose H.264 MP4 for the stopped program.';
        if (!stopped && !originalMovieB()) return 'Choose an original MP4 or MOV on B. Playback copies cannot be used.';
        if (!selected.b || staleAV1Picks.has(selected.b)) return 'Select the original B movie again.';
        const priorHold=av1HistoryHold(stopped);
        if (priorHold) return priorHold;
        const movie=localFiles.b;
        if (!Number.isSafeInteger(movie.lastModified) || !Number.isSafeInteger(movie.size) || movie.size<=0 ||
            av1PriorFiles().filter(f=>f.name===movie.name && f.size===movie.size && f.lastModified===movie.lastModified).length!==1)
            return 'Choose a distinct original movie on B. The file details are ambiguous.';
        return '';
    }
    function originalFileB(plan,review) {
        return !originalFileHold(plan) && (plan.codec==='mpeg2'?macMPEG2Review(plan):
            plan.codec==='av1'?review && capabilities.av1ReviewFileB===true && capabilities.av1Review===true:!review);
    }
    function originalTransportB() {
        return capabilities?.transportFromBVersion===1 && originalMovieB();
    }
    function originalHLSB(plan) {
        return plan?.container==='hls' && capabilities?.hlsFromBVersion===1 && originalMovieB();
    }
    function macTransportB(plan) {
        const hevc=plan?.codec==='hevc';
        return !!desktop && (hevc?capabilities?.hevcTransportToBVersion:capabilities?.h264TransportToBVersion)===1 &&
            Array.isArray(capabilities.muxers) && capabilities.muxers.includes('mp4') &&
            capabilities.muxers.includes('mpegts') && requirements?.video===(hevc?'libx265':'libx264') &&
            plan?.container==='ts' && (hevc || plan.codec==='h264') && !deliveryToBReason(plan) &&
            !unavailable(requirements);
    }
    function macMPEG2Review(plan) {
        return desktop && requirements && capabilities?.mpeg2ReviewFileB===true && plan?.container==='ts' &&
            plan.codec==='mpeg2' && ['progressive','deinterlace'].includes(plan.scan) &&
            ['none','aac','ac3','mp2'].includes(plan.audio) && !unavailable(requirements);
    }
    function needs(args) {
        const arg=key=>args.includes(key)?args[args.indexOf(key)+1]:null;
        return {video:arg('-c:v'),audio:arg('-c:a'),text:arg('-c:s'),pixel:arg('-pix_fmt'),
            muxers:[arg('-f'),arg('-hls_segment_type')==='fmp4'?'mp4':arg('-hls_segment_type')].filter(Boolean)};
    }
    function unavailable(plan,allowUnknown=false) {
        if (!capabilities || !plan) return '';
        const {video,audio,text,pixel,muxers=['mp4']}=plan;
        const missing=[video,audio,text].filter(name=>name && !capabilities.encoders.includes(name));
        if (missing.length) return 'FFmpeg needs '+missing.join(' and ')+'.';
        const absent=Array.isArray(capabilities.muxers) && muxers.find(name=>!capabilities.muxers.includes(name));
        if (absent) return 'FFmpeg needs the '+absent+' muxer.';
        const formats=capabilities.pixelFormats[video];
        if (!Array.isArray(formats) || !formats.length) return allowUnknown?'':'Could not verify pixel formats for '+video+'.';
        if (!formats.includes(pixel)) return video+' cannot use '+pixel+'. Choose '+formats.join(' or ')+'.';
        return '';
    }
    async function checkMac() {
        if (!desktop || checking) return;
        attempted=checking=probe.disabled=true;
        capabilities=null;
        sync();
        try {
            const info=await desktop.postMessage({op:'deliveryCapabilities'});
            if (Array.isArray(info?.encoders) && info.pixelFormats && typeof info.pixelFormats==='object') capabilities=info;
        } catch { /* Recheck stays available after a missing or busy tool. */ }
        checking=probe.disabled=false;
        for (const [i,option] of [...choose.options].slice(0,presets.length).entries()) {
            const [name,settings]=presets[i];
            option.textContent=name+(unavailable(needs(deliveryArgs(settings)))?' · Command only':'');
        }
        refresh();
    }
    // Simple recordings use the same local FFmpeg binary as Advanced.
    // An older shell may not report its capabilities. The native encoder
    // still gets the final decision when there is no conclusive answer.
    function macStatus(plans) {
        if (checking) return {state:'checking',text:'Checking FFmpeg on this Mac…'};
        if (!capabilities) return {state:'unknown',text:'FFmpeg availability unverified. Use Advanced settings → Check again to retry.'};
        const names=new Set();
        for (const {codec='libx264',pixel_format='yuv420p',audio_kbps} of plans) {
            const request={video:codec,pixel:pixel_format,audio:audio_kbps?'aac':null};
            const issue=unavailable(request,true);
            if (issue) return {state:'blocked',text:issue+' Change the codec or pixel format, or check FFmpeg in Advanced settings.'};
            if (unavailable(request)) return {state:'unknown',text:'Could not verify the pixel format. Check FFmpeg in Advanced settings.'};
            names.add(codec);
            if (audio_kbps) names.add('aac');
        }
        return {state:'ready',text:'FFmpeg reports '+[...names].join(', ')+'. Input decoding is checked during recording.'};
    }
    probe.onclick=checkMac;
    function revealCorrection(input) {
        // A restored draft may contain invalid settings in a closed group.
        // Leave the main Advanced section in the operator's control.
        if (external.contains(input)) external.open=true;
        input.closest('details').open=true;
    }
    function correctionField(error) {
        if (error.code==='mono-aac-rate') return controls.audioRate;
        if (error.code==='prores-mov-range') return controls.range;
    }
    let planRevision=0, updatePresets;
    function build(changed) {
        planRevision++;
        done.hidden=true;
        const fmt=wrapper.value;
        if (!desktop && localTS && changed===wrapper && fmt==='ts' && !external.open && controls.service.value===defaults.service)
            controls.service.value='101';
        restrict(codec,containers[fmt].video);
        // An explicit codec switch must not leave the rejected preset on screen.
        const presetCodec=presets[choose.selectedIndex]?.[1].codec;
        if (!desktop && !verifyOnly && changed && ['hevc','av1'].includes(presetCodec) && presetCodec!==codec.value)
            choose.value='';
        restrict(sound,[...containers[fmt].audio,'none']);
        const c=codec.value,pro=c==='prores',modern=['av1','vp9'].includes(c),x=['h264','hevc'].includes(c);
        restrict(profile,['auto',...({h264:['baseline','main','high','high10','high422','high444'],hevc:['main','main10','main422-10','main444-8','main444-10'],prores:['lt','standard','hq','4444']}[c] || [])]);
        if (pro && changed===profile) pixel.value=profile.value==='4444'?'yuv444p10le':'yuv422p10le';
        restrict(pixel,pro?['yuv422p10le','yuv444p10le']:c==='mpeg2'?['yuv420p','yuv422p']:c==='av1'?['yuv420p','yuv420p10le']:[...pixel.options].map(o=>o.value));
        if (pro && changed===pixel) profile.value=pixel.value==='yuv444p10le'?'4444':'standard';
        restrict(controls.audioHz,(fmt==='mxf' || sound.value==='opus')?['48000']:['ac3','mp2'].includes(sound.value)?['48000','44100']:['48000','44100','96000']);
        restrict(controls.channels,sound.value==='mp2'?['2','1']:['2','1','6']);
        // An older draft may already select Full. Keep it visible for correction.
        for (const option of controls.range.options)
            if (option.value==='full') option.disabled=pro && fmt==='mov';
        restrict(controls.tune,[...controls.tune.options].map(o=>o.value).filter(v=>c!=='hevc' || v!=='film'));
        restrict(controls.scan,['h264','mpeg2','prores'].includes(c)?['progressive','deinterlace','tff','bff']:['progressive','deinterlace']);
        restrict(mode,c==='mpeg2'?['vbr','cbr']:modern?['vbr','crf']:['vbr','cbr','crf']);
        if(changed===profile && !pro && profile.value!=='auto') {
            const byProfile={baseline:'yuv420p',main:'yuv420p',high:'yuv420p',high10:'yuv420p10le',high422:'yuv422p',
                high444:'yuv444p',main10:'yuv420p10le','main422-10':'yuv422p10le','main444-8':'yuv444p','main444-10':'yuv444p10le'};
            pixel.value=byProfile[profile.value];
            if(profile.value==='baseline') controls.bframes.value=0;
        }
        if ([wrapper,codec].includes(changed)) {
            if(pro || modern) controls.bframes.value=0;
            if(pro) controls.gop.value=1;
            else if(controls.gop.value==='1')controls.gop.value=c==='mpeg2'?15:60;
        }
        visible(size.value==='custom','width height');
        visible(pro || x,'profile');
        visible(!pro,'mode');
        visible(!pro && mode.value!=='crf','bitrate');
        visible(!pro && mode.value==='crf','crf');
        panels.coding.hidden=pro;
        if (terminalGroups.coding) terminalGroups.coding.hidden=pro;
        const mpegTS=c==='mpeg2' && fmt==='ts';
        visible(mpegTS,'keyPlacement');
        if (!mpegTS) keyPlacement.value=defaults.keyPlacement;
        keyHelp.hidden=!mpegTS;
        keyHelp.textContent=keyPlacement.value==='force'
            ? 'Request a key picture '+(controls.gop.value && controls.gop.validity.valid
                ? keyInterval(controls.gop.value) : 'at each GOP interval')+' from frame 0. Scene cuts can add more. GOPs may remain open.'
            : 'B-frames can shift key pictures away from the target GOP length.';
        visible(!modern,'bframes');
        visible(x,'speed tune refs lookahead sceneThreshold');
        visible(modern,'avSpeed');
        visible(c!=='av1','maxrate bufsize');
        visible(sound.value!=='none','channels audioHz audioIndex');
        visible(!!containers[fmt].text,'captions');
        visible(!['pcm','none'].includes(sound.value),'audioRate');
        panels.mux.hidden=!['ts','hls'].includes(fmt);
        visible(fmt==='hls','segment');
        visible(fmt==='ts','service videoPid muxrate '+transportKeys);
        timingHelp.hidden=fmt!=='ts';
        visible(fmt==='ts' && sound.value!=='none','audioPid');
        refreshSearch();
        const data={};
        let correction;
        edited=false;
        feedback.textContent='';
        active=null;
        controls.audioRate.removeAttribute('aria-invalid');
        controls.range.removeAttribute('aria-invalid');
        try {
            for (const [key,input] of Object.entries(controls)) {
                if (input.parentElement.hidden || input.closest('details').hidden) continue;
                if (input.value==='' || !input.validity.valid) {
                    revealCorrection(input);
                    throw Error('Check '+input.getAttribute('aria-label')+'.');
                }
                if (key!=='width' && key!=='height') data[key]=input.value;
            }
            if (size.value==='custom')data.size=controls.width.value+'x'+controls.height.value;
            if (pro) { data.gop='1'; data.bframes='0'; }
            if (modern) data.bframes='0';
            // Keep older tape snapshots round-trippable when new controls use defaults.
            for (const key of transportKeys.split(' ')) if (data[key]===defaults[key]) delete data[key];
            if (data.keyPlacement==='target') delete data.keyPlacement;
            if (data.captions==='omit') delete data.captions;
            const args=deliveryArgs(data);
            const quote=v=>/^[\w.:/+=,%@-]+$/.test(v)?v:"'"+v.replaceAll("'","'\\''")+"'";
            command.value=labelCommand(args,data).map(quote).join(' ');
            if (!desktop && data.container==='ts' && !deliveryToBReason(data) && reviewTS.checked && !localTS)
                command.value+=' && '+labelCommand(tsReviewArgs(data.codec,data.audio),data).map(quote).join(' ');
            active=data;
            requirements=needs(args);
            message.dataset.state='ready';
            message.textContent=desktop?'Output · '+args.at(-1)+' · FFmpeg on this Mac':
                'FFmpeg command · '+args.at(-1)+' · Replace input.mov with your file and run in an empty folder.';
        } catch (e) {
            command.value='';
            message.dataset.state='error';
            message.textContent=e.message;
            const field=correctionField(e);
            if (field) {
                revealCorrection(field);
                field.setAttribute('aria-invalid','true');
                correction=data;
            }
        }
        if (!verifyOnly) sync();
        return correction;
    }
    // Updating the form is a separate action. Never record an approximation
    // or upload a clip when a requested format is unavailable on this deck.
    fitB.onclick=()=>{
        if (!active || edited) return;
        const plan={...defaults,container:!desktop && active.container==='mov'?'mov':'mp4',codec:'h264',fps:'source',
            bitrate:active.bitrate && +active.bitrate<=20000?active.bitrate:'4000',
            size:active.size,gop:active.gop || '60',audio:active.audio==='none'?'none':'aac'};
        if (localTS && active.container==='ts' && !transportInput()) {
            plan.container='ts';
            plan.service='101';
        }
        plan.bframes=desktop?String(Math.min(+defaults.bframes,+plan.gop-1)):'0';
        if (plan.size!=='source') {
            const [w,h]=plan.size.split('x').map(Number);
            if (w>1920 || h>1920 || w*h>2073600) plan.size=w<h?'720x1280':'1280x720';
            else if (![...size.options].some(o=>o.value===plan.size))
                Object.assign(plan,{size:'custom',width:w,height:h});
        }
        for(const [key,input] of Object.entries(controls)) input.value=plan[key];
        choose.value='';
        build();
        activate();
        feedback.textContent='H.264 settings ready. Review the new settings before recording.';
        toB.focus();
    };
    function privateMovieRoute(input,target) {
        if (!browserHlsRoute(input,target) || transportInput()) return false;
        if (input==='a') return true;
        const movie=localFiles.b;
        return getSource() && !recordings.b && !playbackProxy('b') &&
            (!deviceTakes.has(movie) || (soundCheck?.file===movie && soundCheck.status==='movie')) &&
            !!tapeSet.planTS(input,movie);
    }
    function browserCopy(data) {
        const hls=localHlsEnabled && data.container==='hls';
        const ts=localTS && data.container==='ts';
        const {input,output:target}=getRoute();
        if (ts) {
            if (transportInput()) throw Error('For a local TS output, choose an MP4 or MOV on '+input.toUpperCase()+'.');
            if (data.codec!=='h264') throw Error('For MPEG-TS on '+target.toUpperCase()+', choose H.264. For HEVC, choose MP4.');
            if (+data.service!==101 || +data.videoPid!==256 || (data.audio!=='none' && +data.audioPid!==257) ||
                +data.muxrate!==0 || transportKeys.split(' ').some(key=>key in data))
                throw Error('For '+target.toUpperCase()+', use service 101, video PID 256, AAC PID 257 and automatic transport settings.');
        }
        if (hls) {
            if (!browserHlsRoute(input,target) || transportInput() || data.codec!=='h264')
                throw Error('Local HLS requires H.264 from a local MP4 or MOV on A or B to a new B take.');
            if (+data.segment!==+defaults.segment)
                throw Error('Segment seconds requires FFmpeg. Restore the default for keyframe-based local HLS.');
        }
        const quick=deliveryQuickCopy(ts || hls?{...data,container:'mp4'}:data,soundCheck?.status);
        // A recipe can specify settings WebCodecs cannot enforce. Never
        // drop a changed value when recording, even after restoring a tape.
        const changed=Object.keys(data).filter(k=>ffmpegOnly.has(k) &&
            data[k]!==(browserAVC[k]??defaults[k])).map(k=>controls[k].getAttribute('aria-label'));
        if (changed.length) throw Error('Requires FFmpeg · '+changed.join(', ')+
            (terminalHold()?'. Apply browser defaults for a compatible copy.':'. Use the command or apply browser defaults.'));
        if (hevcPackaging && (hevcTS.checked || hevcHLS.checked) && data.container==='mp4' && data.codec==='hevc' &&
            privateMovieRoute(input,target)) {
            quick.privateHevcTS=hevcTS.checked;
            quick.privateHevcHLS=hevcHLS.checked;
            quick.message=hevcHLS.checked?'HEVC HLS fMP4 · '+(quick.copyAudio?'Copy AAC':'Video only')+
                ' · Up to 120 seconds and 64 MiB. B plays the MP4 review. Save HLS ZIP for the package.':'B plays the MP4 review. Save TS for the original · Program 101 · Video PID 256'+
                (quick.copyAudio?' · AAC PID 257.':' · Video only.');
        }
        if (ts || hls) {
            quick.transportOutput=true;
            if (hls) quick.hlsOutput=true;
            quick.message='Program 101 · Encode H.264 PID 256'+
                (quick.copyAudio?' · Copy AAC to PID 257.':' · Video only. Audio omitted.');
        }
        if (quick.bitrateMode) quick.message+=' Constant video bitrate requested. Actual rates can vary.'+
            (quick.privateHevcHLS?'':' Transport rate is separate.');
        quick.message=quick.message.replace('No audio track in A.', 'No audio track in '+input.toUpperCase()+'.');
        return quick;
    }
    // Keep recipe names stable. Preflight describes the active settings beside Encode.
    function describeDelivery(hold,check,reason) {
        if (desktop || verifyOnly) return;
        const local=!external.open || external.hidden, ts=localTS && !transportInput();
        const localTiming=codec.value==='h264' || wrapper.value==='mp4' && ['hevc','av1'].includes(codec.value);
        controls.fps.parentElement.classList.toggle('ffmpeg-only',!localTiming && controls.fps.value!=='source');
        container.toggleAttribute('data-local',local);
        const unavailable=local && !(globalThis.isSecureContext && globalThis.VideoEncoder?.isConfigSupported && globalThis.VideoFrame)
            ?'Browser encoding needs WebCodecs on HTTPS or localhost. Use External FFmpeg below.':'';
        const label=local?'Audio from source':'Audio encoder';
        if (soundLabel.textContent!==label) {
            soundLabel.textContent=label;
            sound.setAttribute('aria-label',label);
            sound.options[0].text=local?'Copy AAC if present':'AAC';
        }
        const formats=fileMode?'Full file has its own TS and HLS settings. ':'';
        const supported={
            container:codec.value==='h264'?['mp4','mov',...(ts?['ts']:[]),...(ts && localHlsEnabled?['hls']:[])]:['mp4'],
            codec:wrapper.value==='mp4'?['h264','hevc','av1']:['h264'],
            profile:codec.value==='h264'?['auto','baseline','main','high']:['auto','main'],
            fps:localTiming?[...controls.fps.options].map(o=>o.value):['source'],
            pixel:['yuv420p'],mode:codec.value==='h264' && check?.constant?['vbr','cbr']:['vbr'],audio:['aac','none']
        };
        const reasons={
            container:codec.value!=='h264'?'Choose H.264 before changing the container.':'This browser recorder writes MP4 or MOV'+(ts?' and H.264 TS.':'.'),
            codec:'HEVC and AV1 require MP4. Other encoders require FFmpeg.',
            profile:'Use an 8-bit profile for this encoder.',
            fps:'For HEVC or AV1, choose MP4. Other local frame-rate changes require H.264.',
            pixel:'The browser recorder writes 8-bit 4:2:0.',
            mode:'Constant bitrate requires confirmed H.264 support for these settings. Constant quality requires FFmpeg.',
            size:'Use even dimensions up to 1920 per side and 2,073,600 pixels.',
            audio:'The browser copies compatible AAC or leaves audio out.'
        };
        function limit(item,text) {
            if (item.hidden) item.hidden=false;
            if (item.disabled!==!!text) item.disabled=!!text;
            if (item.title!==text) item.title=text;
        }
        for (const [key,menu] of Object.entries(controls)) {
            if (!localMenus.includes(menu)) continue;
            for (const item of menu.options) {
                const [w,h]=item.value.split('x').map(Number);
                const disabled=key==='size' ? w && h && (w>1920 || h>1920 || w*h>2073600) :
                    !supported[key].includes(item.value);
                const incompatible=item.hasAttribute('data-incompatible');
                const rateLimit=local && key==='fps' && check?.rateLimits?.get(item.value);
                limit(item,unavailable || rateLimit || (incompatible?'Unavailable for the selected format or encoder.':
                    local && disabled?reasons[key]:''));
            }
        }
        const main=['hevc','av1'].includes(codec.value) && wrapper.value==='mp4';
        const {input,output}=getRoute();
        const path=codec.value.toUpperCase()+' · '+input.toUpperCase()+' → '+output.toUpperCase();
        const cause=check?.audioIssue?'Source audio':check?.sourceIssue || !getSource()?'Source':
            check?.settings?'Browser encoder':'Settings';
        const specific=main && !edited && done.hidden && !pending;
        const blocked=check?.state==='blocked';
        const detail=specific && (reason || blocked)?
            path+' · '+cause+' · '+(reason || check.text):'';
        for (const [i,[,values]] of presets.entries()) {
            if (i===4) continue;
            const item=choose.options[i];
            let limitText=unavailable;
            if (local && !limitText) {
                const candidate={...defaults};
                for (const [key,value] of Object.entries(values)) candidate[key]=String(value);
                for (const key of transportKeys.split(' ')) delete candidate[key];
                try {
                    browserCopy(candidate);
                } catch (error) { limitText=error.message; }
            }
            limit(item,limitText);
        }
        const timing=check?.rateLimits?.size?'Dimmed frame rates exceed this clip’s picture limit or the encoder’s capabilities. ':'';
        const notice=local?
            timing+(standardRoute()?'Dimmed settings need a different format or External FFmpeg below. '+formats:'Dimmed settings are unavailable for this route. ')+
            (check?.state==='blocked'?check.text:'The recorder checks each file and encoder separately.'):
            'External FFmpeg options are unlocked. Both sections edit the same recipe.';
        const status=local && specific && (detail || (check?.state==='checking'?'Checking '+path+'…':
            check?.state==='ready'?path+' · Ready to encode with these settings.':''));
        const warning=standardRoute()?hold:'';
        const guideText=[status,warning].filter(Boolean).join(' ') || unavailable || (!active?message.textContent:notice);
        if (localGuide.textContent!==guideText) localGuide.textContent=guideText;
        return detail;
    }
    function aspectWarning() {
        if (!desktop || !standardRoute() || !active || edited || active.size==='source' || !getSource() || +active.videoIndex) return '';
        const video=deckFormat.video('a');
        if (!video?.width || !video.height) return '';
        const [w,h]=active.size.split('x').map(Number);
        if (Math.abs((w/h)/(video.width/video.height)-1)<=.015) return '';
        const cropped=['Left','Right','Top','Bottom'].some(k=>+active['crop'+k]);
        return video.width+'×'+video.height+' → '+w+'×'+h+' changes the aspect ratio. '+
            (cropped?'':'FFmpeg will add padding. ')+'Direct comparison will be unavailable. '+
            (cropped?'Clear the crop and choose ':'Choose ')+'Frame size → Source to match A.';
    }
    // Keep only the result for the current immutable take. A late read
    // cannot enable Replace B for a different source or audio choice.
    let soundCheck,held=false;
    function checkTake(file,input) {
        if (soundCheck?.file===file) return;
        soundCheck?.control.abort();
        soundCheck=null;
        if (!file) return;
        const control=new AbortController();
        const state=soundCheck={file,control,status:'checking'};
        import('./quick-encode.js?v=studio1815').then(({inspectCameraRecording})=>
            inspectCameraRecording(file,control.signal)).catch(()=>({status:'unverified'})).then(info=>{
            if (state!==soundCheck || input!==getRoute().input || file!==localFiles[input]) return;
            state.status=info.status;
            const end=info.audioEndMs;
            state.details=[
                info.fullSrgb && input.toUpperCase()+' declares full-range video with sRGB transfer.',
                info.variableAAC && 'AAC packet spacing varies.',
                end && 'The audio track ends about '+Math.abs(end)+' ms '+(end<0?'before':'after')+' the picture.'
            ].filter(Boolean).join(' ');
            sync();
        });
    }
    let boundRoute, pickerRoute, lastCheck;
    function stopInspections() {
        soundCheck?.control.abort();
        soundCheck=null;
        languageRead?.control.abort();
        languageRead=null;
        movieRead?.control.abort();
        movieRead=null;
    }
    function invalidateRoute() {
        boundRoute=routeState();
        planRevision++;
        if (pickerRoute) pickerRoute=null;
        stopInspections();
        av1Review.checked=useLanguage.checked=reviewTS.checked=false;
        preview.open=false;
        if (!boundRoute.standard) external.open=false;
        feedback.textContent='';
        // Discard a route-specific terminal edit and rebuild the command
        // from the current fields. Never reuse a label from a previous file.
        if (edited) resetFields();
        else build();
    }
    function sync() {
        // Clearing the decks during pagehide can refresh the editor. Never
        // restart a local file inspection after WebKit has revoked its Blob.
        if (unloadingPlayer) return;
        const state=routeState();
        // The completed encode itself changed the destination. Rebuilding fields
        // here would discard the receipt and its Save action on Quick or Apple.
        // A new picker or source resets done before validating the next job.
        if (!done.hidden && !pending) return;
        if (boundRoute && !sameRoute(boundRoute,state) && !pending) {
            invalidateRoute();
            return;
        }
        boundRoute=state;
        const {input,target,source,standard}=state, src=input.toUpperCase(), dst=target.toUpperCase();
        const fromB=folderB(), blockedMac=!!desktop && !standard;
        const hlsFromB=originalHLSB(active);
        const fileRoute=fromB && fileBPlan(active);
        const fileHold=fileRoute && originalFileHold(active);
        const savedRoute=fileRoute && !fileHold;
        const expired=fromB && staleAV1Picks.has(selected.b);
        const folderHelp=fromB && nativePrograms.b?(fileHold || 'Save the selected stopped program as a new H.264 MP4 take on B.'):expired?pickAgain:
            fileRoute?(fileHold || 'Save B to a folder or save a new take on B. A stays unchanged.'):
            fromB && (originalForFolderB() || pickedOriginalB())?
            'Encode B’s AV1 original to a new folder. Both decks stay loaded. The H.264 copy is for playback only.':
            hlsFromB?'Save B to a folder or save HLS and load the matching MP4 review as a new B take.':
            originalTransportB() && macTransportB(active)?
            'Save B to a folder or replace B with an MP4 review. Save original TS keeps the new stream.':
            'Save B to a new folder. Both decks stay loaded. To replace B, return to Mac settings.';
        const folderLabel=fromB?'Encode B to folder…':'Encode to folder…';
        if (render.textContent!==folderLabel) render.textContent=folderLabel;
        copy.hidden=save.hidden=!!desktop && !standard;
        external.hidden=keep.hidden=!standard;
        loadB.hidden=!!desktop || !standard;
        const stoppedRoute=fromB && !!nativePrograms.b;
        render.hidden=!desktop || (blockedMac && !fromB) || stoppedRoute;
        const hold=terminalHold();
        if (hold) {
            // The editable preview is itself a copy path, even when closed.
            if (!held) feedback.textContent='';
            held=true;
            command.value='';
            edited=false;
            if (active) {
                message.dataset.state=fromB && !expired?'ready':'error';
                message.textContent=fromB?folderHelp:hold;
            }
        } else if (held) {
            held=false;
            // A replacement can arrive after the old form has been reset.
            // Rebuild from the controls, never from the previous command.
            build();
            return;
        }
        preview.hidden=!!hold;
        updatePresets?.();
        dock.hidden=output.hidden || (fromB && !hlsFromB && !fileRoute);
        toB.hidden=!!fileRoute && active.codec!=='mpeg2';
        const warn=!!active && !edited && (!hold || fromB) && ['ts','hls'].includes(active.container);
        if (scope.hidden===warn) {
            scope.hidden=!warn;
            scope.textContent=warn?'This export omits SCTE-35 splice cues and separate subtitle and teletext tracks. Keep the original file. Verify embedded captions separately.':'';
            for (const [control,description] of serviceActions) {
                if (warn) control.setAttribute('aria-describedby',[description,scope.id].filter(Boolean).join(' '));
                else if (description) control.setAttribute('aria-describedby',description);
                else control.removeAttribute('aria-describedby');
            }
        }
        checkTake(!desktop && deviceTakes.has(source) && source.type==='video/mp4'?source:null,input);
        updateLanguage();
        reviewOption.hidden=!!hold || !!desktop || localTS || active?.container!=='ts' || !!deliveryToBReason(active);
        reviewTS.disabled=edited;
        if (reviewOption.hidden) reviewTS.checked=false;
        const issue=active && unavailable(requirements);
        if (desktop) {
            av1Option.hidden=(!savedRoute && (blockedMac || !!hold)) || edited || active?.codec!=='av1' || active.container!=='mp4';
            const [w,h]=(active?.size || '').split('x').map(Number);
            const sizeOK=active?.size==='source' || (Math.max(w,h)<=1920 && Math.min(w,h)<=1080 &&
                Math.max(w,h)>=320 && Math.min(w,h)>=180 && Math.max(w,h)<=4*Math.min(w,h));
            const blocked=av1Option.hidden || !!issue || capabilities?.av1Review!==true || !sizeOK ||
                active.fps==='source' || active.pixel!=='yuv420p' || active.scan!=='progressive' ||
                active.range!=='limited' || active.color!=='bt709' || active.captions==='text' ||
                !(active.audio==='none' || (active.audio==='aac' && +active.channels<=2 && +active.audioHz<=48000));
            if (blocked) av1Review.checked=false;
            av1Review.disabled=blocked || pending;
            av1Hint.textContent=capabilities?.av1Review!==true?'AV1 review for B needs compatible Mac FFmpeg tools.':
                blocked?'AV1 review for B needs 320×180 to 1920×1080 in either orientation, fixed fps, progressive 8-bit limited BT.709, no text track and mono or stereo AAC up to 48 kHz or no audio.':
                'AV1 review for B · Disable screen tools and check the original. Up to 120 s and 3,600 pictures. Encode to folder and Terminal use ordinary AV1.';
        }
        if (desktop) {
            availability.dataset.state=issue || (!capabilities && !checking)?'error':'ready';
            availability.textContent=blockedMac && !fromB?nativeHelp:checking?'Checking FFmpeg on this Mac…':
                hold && !fromB?'Open a verified MP4 or MOV of this program to prepare a terminal command.':
                !capabilities?'Cannot check local encoders. Check Homebrew FFmpeg and try again. You can still copy a command.':
                issue?issue+(fromB?'':' You can still copy this command for another computer.'):
                active?'Available here · '+[requirements.video,requirements.pixel,requirements.audio,requirements.text,
                    ...(capabilities.muxers?requirements.muxers:['container unverified'])].filter(Boolean).join(' · '):
                'Check the highlighted settings below.';
        }
        const audioBlock=desktop?describeMacAudio(state,fromB):'';
        render.disabled=(render.hidden && !stoppedRoute) || pending || !!audioBlock || !active || edited || !getSource() || (desktop && (!capabilities || !!issue));
        let reason='',quick=null;
        if (fileRoute && active.codec==='mpeg2') reason=
            (capabilities?.mpeg2ReviewFileB!==true?'This Mac version cannot save MPEG-2 with playback.':
            !macMPEG2Review(active)?'Choose progressive or deinterlaced MPEG-2 and AAC, AC-3, MP2 or no audio.':'');
        else if (blockedMac && !hlsFromB) reason=fromB?folderHelp:nativeHelp;
        else if (active && !edited) {
            if (desktop) reason=audioBlock || (av1Review.checked && av1HistoryHold()) || (macMPEG2Review(active)?'':deliveryToBReason(active)) || (!capabilities?availability.textContent:issue || '');
            else try {
                quick=browserCopy(active);
            } catch(e) {reason=e.message;}
        } else reason=edited?'Restore the command to encode from the controls.':'Check the highlighted settings below.';
        // The direct MP4/MOV recorder understands fragmented takes. The TS
        // path needs a complete movie even when audio is explicitly omitted.
        // inspectCameraRecording returns 'movie' only for a non-fragmented take.
        if (hevcPackaging) {
            hevcOption.hidden=quick?.codec!=='hevc' || active?.container!=='mp4' || !privateMovieRoute(input,target);
            hevcMP4.disabled=hevcHLS.disabled=hevcTS.disabled=pending || hevcOption.hidden;
            if (hevcOption.hidden && !pending) hevcMP4.checked=true;
        }
        const takeHold=localTS && (active?.container==='ts' || quick?.hlsOutput || (quick?.privateHevcTS || quick?.privateHevcHLS)) && !edited && soundCheck && soundCheck.status!=='movie';
        if (takeHold) {
            reason=soundCheck.status==='checking'?'Checking the recording for MPEG-TS…':
                soundCheck.status==='unverified'?'Could not verify this recording. Choose a complete, non-fragmented MP4 or MOV for MPEG-TS.':
                'This recording is fragmented. Local MPEG-TS needs a complete BT.709 SDR movie. Keep the original.';
        }
        fitB.hidden=blockedMac || !!takeHold || !active || edited || !reason || !!(desktop && (!capabilities || issue));
        route.hidden=!!takeHold && !soundCheck.details;
        let bars='';
        if (quick?.transportOutput && quick.width && quick.height) {
            const video=deckFormat.video(input);
            if (video?.width && video.height) {
                const aspect=(video.width*quick.height)/(video.height*quick.width);
                if (Math.abs(aspect-1)>.015)
                    bars=aspect<1?'The full picture fits with black bars on the sides. ':
                        'The full picture fits with black bars above and below. ';
            }
        }
        const help=(takeHold?soundCheck.details:bars)?toBHelp+' '+route.id:toBHelp;
        // Keep the service warning attached when the size or destination hint changes.
        toB.setAttribute('aria-describedby',[dock.querySelector('#encoder-status')?.id,help,desktop && macTracks.id,
            warn && scope.id].filter(Boolean).join(' '));
        const hint=(quick?.privateHevcTS || quick?.privateHevcHLS) && !takeHold?bars+quick.message:fromB?folderHelp:blockedMac?nativeHelp:takeHold?soundCheck.details || '':quick?.transportOutput?
            quick.hlsOutput?bars+'Local HLS · Up to 120 s and 3,600 frames. Each keyframe starts a segment. B plays the checked segments. Download ZIP to keep the package.':
            bars+dst+' opens the checked transport stream. Choose Save TS to keep the file.':
            !standard?'Encode '+src+' → '+dst+'. '+(input===target?'Confirm before replacing the current source.':'The source stays unchanged.'):reopenHint(active);
        if (route.textContent!==hint) route.textContent=hint;
        route.hidden=!desktop && active?.codec==='h264' && ['mp4','mov'].includes(active.container) && !takeHold && !bars && standard;
        const replacing=!!files[target] || (target==='b' && !!savedB) || (quick?.transportOutput && packetOnly[target]);
        const tsPreset=localTS && active?.container==='ts' && !transportInput();
        fitB.textContent=desktop?'Use H.264 defaults for B':tsPreset?'Apply H.264 TS defaults':'Apply browser defaults';
        if (!reason && !getSource()) reason=source?
            'Use a local MP4, MOV or a supported program from a transport stream in '+src+'.':'Load a local master in '+src+' first.';
        if (!reason && quick?.hlsOutput && !tapeSet.planTS(input,source))
            reason='Keep B on the working tape and make room for a new encode before creating HLS.';
        if (!reason && quick?.copyAudio && soundCheck) {
            if ((quick.transportOutput || quick.privateHevcTS || quick.privateHevcHLS) && soundCheck.status==='absent')
                reason=src+' has no audio. Choose No audio to make a video-only copy.';
            if (soundCheck.status==='checking') reason='Checking recorded audio…';
            if (soundCheck.status==='unsupported') reason='Cannot copy this recording’s audio safely. Choose No audio under Audio or use FFmpeg. The original stays on '+src+'.';
            if (soundCheck.status==='unverified') reason='Could not verify this take. Save the original and try another recording.';
        }
        const check=output.hidden || (blockedMac && !fromB)?null:checkPlan(!desktop && quick && !reason?[quick]:[],true);
        if (desktop && check?.stop) render.disabled=true;
        lastCheck=check;
        const localBlock=describeDelivery(hold,check,reason);
        fileB.hidden=diskHelp.hidden=!desktop || (blockedMac && !(fileRoute && active.container==='mp4')) || !active || !['mp4','mov','ts','mxf','webm'].includes(active.container);
        const fileReview=av1Review.checked && !av1Option.hidden;
        const reviewHeld=fileReview && capabilities?.av1ReviewFileB!==true;
        const fileReason=fileRoute && (fileHold || audioBlock || issue || (check?.stop && check.text) ||
            (active.codec==='av1' && (!fileReview || reviewHeld) &&
                (reviewHeld?'This Mac version cannot save AV1 review files.':av1Review.disabled?av1Hint.textContent:'Check AV1 review to save a new B take.')));
        fileB.disabled=fileB.hidden || render.disabled || (!!hold && !savedRoute) || pending || reviewHeld || !!fileReason;
        diskHelp.textContent=fileReason || (reviewHeld?'This Mac version only supports direct AV1 review. Uncheck review to save ordinary AV1.':
            fileReview?'Save a verified AV1 MP4 up to 256 MiB. B loads file statistics. Playback depends on the decoder.':diskDefault);
        if (!reason && (check?.stop || (!desktop && check?.state==='blocked')))
            reason=check.text || 'These settings are unavailable for this source.';
        // Offer a single, explicit change only when the relevant check failed.
        // A decoder failure cannot be repaired by changing the output profile.
        const videoOnly=!takeHold && quick?.copyAudio && (soundCheck?.status==='unsupported' || check?.audioIssue) && getSource();
        const automatic=quick && !['av1','hevc'].includes(quick.codec) && check?.settings && quick.profile!=='auto';
        const avcInstead=['av1','hevc'].includes(quick?.codec) && check?.state==='blocked' && check.settings;
        adjust.hidden=!(videoOnly || automatic || avcInstead);
        adjust.textContent=videoOnly?'Switch to video only':avcInstead?'Switch to H.264':'Try Automatic profile';
        adjust.onclick=()=>{
            if (adjust.hidden) return;
            const control=videoOnly?sound:avcInstead?codec:profile;
            control.value=videoOnly?'none':avcInstead?'h264':'auto';
            build(control);
            activate();
            control.closest('details').open=true;
            control.focus();
        };
        if (fileRoute) reason=fileReason || (active.codec==='mpeg2'?reason:'');
        toB.disabled=!!reason || toB.hidden || (!!fileRoute && render.disabled);
        const offerTransport=(standard || originalTransportB()) && macTransportB(active);
        transportB.disabled=!offerTransport || (standard?toB.disabled:render.disabled);
        if (offerTransport) {
            transportB.textContent=active.codec==='hevc'?'Encode HEVC TS + review on B':'Encode H.264 TS + review on B';
            const anchor=standard?toB:render;
            if (transportB.previousElementSibling!==anchor) anchor.after(transportB);
        } else transportB.remove();
        const hls=desktop && wrapper.value==='hls', ts=desktop && wrapper.value==='ts';
        const recordLabel=quick?.privateHevcHLS?'Encode HEVC HLS fMP4 + new MP4 review on B':
            quick?.privateHevcTS?(input==='b'?'Encode HEVC TS + new MP4 review on B':replacing?'Encode HEVC TS + replace B with MP4 review':'Encode HEVC TS + review MP4 on B'):
            quick?.hlsOutput?'Encode HLS → New B':quick?.transportOutput?(replacing?'Replace '+dst+' with MPEG-TS':'Encode MPEG-TS → '+dst):
            fileRoute && active.codec==='mpeg2'?'Save MPEG-2 TS + review on new B':hlsFromB?'Save HLS + review on new B':hls && standard?'Save HLS + review on B':ts && standard?'Save MPEG-TS + review on B':
            replacing?'Replace '+dst:'Encode '+src+' → '+dst;
        if (toB.textContent!==recordLabel) toB.textContent=recordLabel;
        why.dataset.state=reason?'blocked':'ready';
        why.textContent=reason || (fileRoute?folderHelp:!desktop?quick.message:fileReview?
            'Direct to B · 48 MiB including any H.264 preview. Playback required. VMAF uses the AV1 original.'+
                (localFiles.b?' Keep the previous B in the take list.':''):
            active.codec==='av1'?
            'AV1 MP4 · 48 MiB total including any H.264 playback copy. Save and VMAF use the AV1 original. B changes once playback is verified.':
            'This Mac · Up to 48 MiB. B changes once the new movie plays.');
        // The browser copies the source AAC. The terminal recipe can specify
        // a different rate or layout. The completed job has its own receipt.
        if (!reason && ['hevc','av1'].includes(quick?.codec)) {
            if (quick.copyAudio && check?.sourceAAC?.absent)
                why.textContent=deliveryQuickCopy(active,'absent').message.replace('No audio track in A.', 'No audio track in '+src+'.');
            why.textContent+=' Separate captions are omitted.';
        }
        if (!reason && quick?.transportOutput && quick.copyAudio && check?.state) {
            const audio=check.sourceAAC, format=copiedAACFormat(audio);
            if (format) why.textContent+=' Keeps '+format+' from '+src+'.';
            why.textContent+=audio?.language?' AAC language · '+audio.language+'.':
                ' No verified language tag. AAC language may be unspecified.';
        }
        if (!reason && quick?.transportOutput)
            why.textContent+=(active.fps==='source'?' Source timing.':' '+active.fps+' fps.')+' Checks three pictures before replacing '+dst+'. MP4 stage up to 64 MiB, TS up to 96 MiB.'+
                ' Edit lists and separate captions omitted. Service name becomes VideoBench.';
        if (!reason && check?.sizeWarning) {
            why.dataset.state='warning';
            why.textContent=check.sizeWarning+' '+why.textContent;
        }
        if (hls && !reason) why.textContent='Choose a private folder for the HLS package. B changes only if the MP4 review copy from the same '+
            (active.codec==='hevc'?'fMP4':'TS')+' segments plays and fits within 48 MiB.';
        if (ts && !reason) why.textContent=macMPEG2Review(active)?
            'Save output.ts up to 256 MiB. Open the H.264 review transcode for playback. VMAF uses the saved MPEG-2 TS.':
            'Choose a private folder for output.ts. B uses a playable MP4 stream copy up to 48 MiB from that TS (up to 64 MiB). Keep the TS for transport checks.';
        if (!reviewOption.hidden && !edited) why.textContent=(reviewTS.checked?'':'Select the review.mp4 option above. ')+
            'Copy the command, replace input.mov and run it in a new folder. Choose Load finished file into B… and select review.mp4. Keep output.ts for transport checks.'+
            (active.codec==='hevc'?' If this browser cannot play HEVC, B stays unchanged.':'');
        const fileAdvice=av1FileAdvice();
        if (!reason && fileAdvice) why.textContent=fileAdvice+' '+why.textContent;
        const statsOnly=!fileRoute && desktop && !fileB.disabled && !edited && !!reason;
        if (statsOnly) why.textContent='Temporary playback copy unavailable. '+reason;
        const warning=aspectWarning();
        if (warning) {
            if (!reason) why.dataset.state='warning';
            why.textContent=warning+' '+why.textContent;
        }
        // The same route is visible when the full editor is collapsed.
        if (!output.hidden) guideTarget.textContent=fromB?(issue || folderHelp):blockedMac?nativeHelp:!active?'Check the advanced settings.':edited?'Edited command · Restore to record here.':
            takeHold?(soundCheck.status==='checking'?reason:
                soundCheck.status==='unsupported'?'MPEG-TS unavailable. A separate MP4 copy may omit this audio.':
                soundCheck.status==='unverified'?'MPEG-TS unavailable. Save the original recording.':
                'MPEG-TS unavailable. Try MP4 or MOV for a separate copy.'):
            localBlock?localBlock:
            !standard && reason?reason:
            hold && reason?'Terminal export unavailable for this transport stream. See the copy options below.':
            statsOnly?'Save to file & load B shows statistics. Playback depends on the format.':
            !fitB.hidden?(desktop?'Save to a folder or switch to H.264 for B.':
                tsPreset?'Use the FFmpeg command or apply H.264 TS defaults for B.':'FFmpeg command · Choose Apply browser defaults to try H.264 here.'):
            check?.state==='checking'?'Checking whether this copy can go to '+dst+'…':
            check?.audioIssue?reason:
            reason?'Cannot record to '+dst+' yet. See the recording controls below.':
            (quick?.privateHevcTS || quick?.privateHevcHLS)?quick.message:
            quick?.hlsOutput?'Encode a new HLS take on B. Previous takes stay on the working tape.':
            hls || ts?'Save the package and review a playable copy on B.':
            (replacing?'Encoding replaces '+dst+'.':'Encode directly to '+dst+'.')+(desktop?' A stays unchanged.':' Keep this tab visible.');
        loadB.disabled=!standard || !source || !!fromURL[input];
        copy.disabled=save.disabled=!command.value.trim();
        command.disabled=!!hold || !active;
        if (desktop && standard && active && !getSource())feedback.textContent='Choose a local MP4 or MOV on A. For MPEG-TS, use a lossless program copy.';
        else if (feedback.textContent.startsWith('Choose a local MP4'))feedback.textContent='';
    }
    function summary() {
        if (!active) return 'Check the highlighted advanced settings';
        const v=active;
        const quality=v.codec==='prores'?v.profile.toUpperCase():v.mode==='crf'?'CRF '+v.crf:v.bitrate+' kb/s';
        return [v.container.toUpperCase(),codec.selectedOptions[0].text.split(' / ')[0],
            v.size==='source'?'Source size':v.size==='fit720'?'Fit up to 720p':v.size.replace('x',' × '),quality,
            v.audio==='none'?'No audio':!desktop && v.audio==='aac' && !toB.disabled?'Keep source AAC':v.audio.toUpperCase(),
            v.keyPlacement==='force' && 'Force key pictures '+keyInterval(v.gop),
            v.captions==='text' && 'Timed text'].filter(Boolean).join(' · ');
    }
    function apply() {
        useLanguage.checked=false;
        if (choose.selectedIndex>=presets.length) choose.selectedIndex=0;
        if (!desktop && choose.selectedIndex===4) choose.selectedIndex=17;
        const data={...defaults,...presets[choose.selectedIndex][1]};
        for (const [key,input] of Object.entries(controls)) input.value=data[key];
        build();
    }
    function activate() {
        visited=true;
        showPlan(summary());
    }
    choose.onchange=reset.onclick=()=>{apply();activate();};
    fields.oninput=fields.onchange=terminalFields.oninput=terminalFields.onchange=e=>{build(e.target);activate();};
    command.oninput=()=>{
        useLanguage.checked=false;
        planRevision++;
        edited=true;
        sync();
        activate();
        feedback.textContent='Terminal edits apply only to the command. Restore the command to encode from the controls.';
    };
    rebuild.onclick=()=>{build();activate();};
    copy.onclick=async()=>{
        if (!sameRoute(boundRoute) || terminalHold() || copy.disabled) return;
        const text=command.value, revision=planRevision;
        const current=()=>sameRoute(boundRoute) && !terminalHold() && revision===planRevision && command.value===text;
        try {
            await navigator.clipboard.writeText(text);
            if (current()) feedback.textContent='Command copied. Run in a new, empty folder.';
        } catch {
            if (!current()) return;
            preview.open=true;
            command.focus();
            command.select();
            feedback.textContent='Select Copy in the text menu.';
        }
    };
    save.onclick=()=>{
        if (!sameRoute(boundRoute) || terminalHold() || save.disabled) return;
        requestDownload('VideoBench-FFmpeg.txt',command.value+'\n','text/plain');
        feedback.textContent='Saving FFmpeg command…';
    };
    async function intoB(file,directTS=false) {
        if (directTS && (file || transportB.disabled || !macTransportB(active))) return;
        const state=routeState();
        if (!sameRoute(boundRoute,state)) { invalidateRoute();return; }
        const hlsFromB=!file && !directTS && originalHLSB(active);
        const mpegFromB=!state.standard && !file && !directTS && active?.codec==='mpeg2' && originalFileB(active,false);
        if (pending || ((desktop || file) && !state.standard && !mpegFromB && !hlsFromB && !(directTS && originalTransportB())) || (file && loadB.disabled) ||
            (!file && ((!directTS && toB.disabled) || !active || edited || !getSource()))) return;
        if (directTS && !confirm('Replace B with an MP4 review? Choose Save original TS after encoding to keep the MPEG-TS file.')) return;
        pending=true;
        if (!visited && !file) activate();
        done.hidden=true;
        const mpeg2=!file && macMPEG2Review(active);
        const revision=planRevision;
        const reviewAV1=!!desktop && !file && !av1Option.hidden && av1Review.checked;
        let overLimit=false;
        const format=active?.container==='ts'?'MPEG-TS':active?.container==='hls'?'HLS package':'';
        feedback.textContent=file?'Checking the finished movie…':directTS?'Preparing the MPEG-TS and MP4 review…':desktop && format?'Choose a private folder for the '+format+'…':
            desktop?'Encoding on this Mac…':'Preparing a browser copy…';
        try {
            const spec=desktop || file ? undefined : browserCopy(active);
            if (hevcPackaging && !file && ((hevcTS.checked && !spec?.privateHevcTS) || (hevcHLS.checked && !spec?.privateHevcHLS)))
                throw Error('The selected movie changed. Check the tape before encoding.');
            const copy=await run(file && edited?{}:{...active},mpeg2?'mpeg2-b':state.target,file,spec,
                ()=>revision===planRevision && sameRoute(state) && (!mpeg2 || macMPEG2Review(active)) &&
                    (!mpegFromB || originalFileB(active,false)) && (!hlsFromB || originalHLSB(active)) &&
                    (!directTS || ((state.standard || originalTransportB()) && macTransportB(active))),reviewAV1,directTS);
            feedback.textContent=copy;
            done.scrollIntoView({block:'nearest'});
        } catch (err) {
            overLimit=reviewAV1 && (err?.message || err)?.toString().startsWith('The delivery and any playback copy for B exceed 48 MiB total.');
            feedback.textContent=!mpeg2 && !(directTS && active?.codec==='hevc') && dock.querySelector('#encoder-status')?'':err?.message ||
                (typeof err==='string'?err:'Unable to load '+state.target.toUpperCase()+'. Check the output format.');
            if (desktop && format) feedback.scrollIntoView({block:'nearest'});
        } finally {pending=false;sync();}
        if (overLimit && revision===planRevision && sameRoute(state)) {
            const advice=av1FileAdvice();
            if (advice) feedback.textContent='The delivery and any playback copy for B exceed 48 MiB total. B is unchanged. '+advice;
        }
    }
    transportB.onclick=()=>intoB(null,true);
    toB.onclick=()=>intoB(null);
    loadB.onclick=()=>{
        if (loadB.disabled || loadB.hidden || !standardRoute() || !sameRoute(boundRoute)) return;
        pickerRoute={state:boundRoute,revision:planRevision};
        picker.value='';
        picker.click();
    };
    picker.onchange=()=>{
        const request=pickerRoute;
        pickerRoute=undefined;
        if (request===null || (request && (request.revision!==planRevision || !sameRoute(request.state)))) return;
        if (picker.files[0] && standardRoute()) intoB(picker.files[0]);
    };
    fileB.onclick=async()=>{
        const fromB=!standardRoute();
        if (!desktop || (fromB && (active?.container!=='mp4' || !originalFileB(active,av1Review.checked))) || !sameRoute(boundRoute) || pending || fileB.hidden || fileB.disabled || !active || edited || !getSource())return;
        pending=true;
        done.hidden=true;
        const revision=planRevision,state=boundRoute,reviewAV1=av1Review.checked && !av1Option.hidden;
        const current=()=>revision===planRevision && sameRoute(state) &&
            (!fromB || originalFileB(active,reviewAV1)) && (!reviewAV1 || (av1Review.checked && capabilities?.av1ReviewFileB===true));
        feedback.textContent='B stays unchanged until the file is saved and checked.';
        try {
            feedback.textContent=await run({...active},'saved-b',null,null,current,reviewAV1);
        } catch (error) {
            feedback.textContent=error?.message || (typeof error==='string'?error:'Unable to save. Check the folder and available disk space.');
        } finally { pending=false;sync(); }
    };
    render.onclick=async()=>{
        const state=boundRoute, fromB=folderB(), revision=planRevision;
        if (!desktop || (!standardRoute() && !fromB) || !sameRoute(state) || pending ||
            render.hidden || render.disabled || !active || edited || !getSource())return;
        const current=()=>sameRoute(state) && revision===planRevision && (!fromB || folderB());
        feedback.textContent='Choose a destination. FFmpeg will write a new folder.';
        try {
            const reply=fromB?await run({...active},'folder-b',null,null,current):await run({...active});
            feedback.textContent='Saved '+reply.file+' in '+reply.folder+' · '+reply.files+' file'+(reply.files===1?'':'s')+'.';
        } catch (err) {
            feedback.textContent=err?.message || 'Unable to encode. Check the source and FFmpeg installation.';
        }
    };
    function resetFields() {
        visited=false;
        query.value='';
        choose.selectedIndex=0;
        remember.checked=true;
        preview.open=false;
        external.open=false;
        apply();
        choose.value='';
    }
    function snapshot() {
        if (!standardRoute() || !visited || !remember.checked || !active || !localFiles.a || fromURL.a ||
            recordings.a?.video===localFiles.a || isTransportPreview(localFiles.a)) return;
        return currentPlan();
    }
    function currentPlan() {
        return {version:1,preset:choose.selectedIndex<presets.length?choose.selectedIndex:0,values:{...active}};
    }
    function restore(draft,named=false) {
        useLanguage.checked=false;
        // The preset is just a starting point. Require a complete, lossless
        // round trip through the current form before offering its settings.
        try {
            const {preset,values}=draft;
            if (draft.version!==1 || !Number.isInteger(preset) || !presets[preset] ||
                Object.keys(draft).length!==3 || Object.values(values).some(v=>typeof v!=='string'))
                throw Error();
            let warning;
            try { deliveryArgs(values); }
            catch (e) {
                if (named || !correctionField(e)) throw e;
                warning=e.message;
            }
            choose.selectedIndex=preset;
            const data={...defaults,...values};
            if (![...size.options].some(o=>o.value===data.size)) {
                [data.width,data.height]=data.size.split('x');
                data.size='custom';
            }
            for (const [key,input] of Object.entries(controls)) input.value=data[key];
            // A draft awaiting correction must round-trip without becoming
            // an active command, a new snapshot or an executable native job.
            const correction=build();
            const restored=warning?correction:active;
            if (!restored || Object.keys(values).length!==Object.keys(restored).length ||
                Object.entries(restored).some(([k,v])=>v!==values[k])) throw Error();
            visited=true;
            if (!named) remember.checked=true;
            return 'Delivery settings restored in Encode → Advanced settings. '+(warning || 'Review before encoding.');
        } catch {
            if (named) throw Error('Invalid saved preset.');
            resetFields();
            return 'Delivery settings could not be restored. Check the preset before encoding.';
        }
    }
    if (verifyOnly) return {restore};
    // The native shell uses a different local origin after relaunch.
    // Query saved names only when the user opens this browser control.
    if (!desktop && globalThis.isSecureContext) {
        const library=node('details'), status=node('output');
        library.id='delivery-presets';
        status.setAttribute('role','status');
        library.append(node('summary','','My presets'),node('p','',
            'Save up to 32 names and encoder settings in this browser. Use a label without private details. '+
            'Files and terminal edits stay out. Clearing site data or closing a private window can erase presets.'));
        const add=node('div','delivery-top'), pick=node('div','delivery-top');
        const label=field(add,'New preset name',node('input'));
        label.type='text';
        label.maxLength=48;
        label.autocomplete='off';
        const store=button('Save preset'), load=button('Load preset'), remove=button('Remove preset');
        const saved=select(pick,'Saved presets',[]);
        const actions=node('div','record-targets');
        add.append(store);
        actions.append(load,remove);
        pick.append(actions);
        library.append(add,pick,status);
        if (desktop) profiles.after(library);
        else fields.after(library);
        let busy=false;
        function update() {
            store.disabled=busy || !active || edited;
            label.disabled=busy;
            saved.disabled=busy || saved.options.length===0;
            load.disabled=remove.disabled=busy || !saved.value;
        }
        updatePresets=update;
        async function manage(action) {
            if (busy || (action==='save' && (!active || edited))) return;
            const name=action==='save'?label.value.trim().normalize('NFC'):saved.value;
            if (action==='remove' && !confirm('Remove “'+name+'” from this browser?')) return;
            const revision=planRevision;
            busy=true;
            update();
            status.dataset.state='ready';
            status.textContent='Checking saved presets…';
            try {
                const plan=action==='save'?{...currentPlan(),reviewTS:reviewTS.checked}:undefined;
                const result=await deliveryPresetStorage(action,name,plan);
                if (action==='load') {
                    // Switching to a quick profile can close Advanced without
                    // rebuilding this form. A late read must not switch it back.
                    if (revision!==planRevision || library.closest('details:not([open]), dialog:not([open]), [hidden]')) {
                        status.textContent='The editor changed. Choose Load preset again.';
                        return;
                    }
                    // A valid partial recipe can still lose fields when restored.
                    // Exercise the exact controls offscreen before touching this form.
                    const trial=mountBroadcastEncoder({node,button,field,select,number,container:node('div'),
                        output:node('div'),done:node('div'),verifyOnly:true,appleAvailable});
                    const {reviewTS:review,...draft}=result;
                    trial.restore(draft,true);
                    if (typeof review!=='boolean' || (review &&
                        (draft.values.container!=='ts' || deliveryToBReason(draft.values)))) throw Error();
                    reviewTS.checked=review;
                    restore(draft,true);
                    activate();
                    status.textContent='Loaded “'+name+'”. Review the settings before encoding.';
                } else {
                    saved.replaceChildren(...(result || []).map(key=>new Option(key,key)));
                    if (action==='save') {
                        label.value='';
                        saved.value=name;
                        status.textContent='Saved “'+name+'” in this browser.';
                    } else if (action==='remove') status.textContent='Removed “'+name+'”.';
                    else status.textContent=saved.options.length?'Choose a preset to load or remove.':'No saved presets yet.';
                }
            } catch (err) {
                status.dataset.state='error';
                status.textContent=err.name==='ConstraintError'?'That name is already saved. Choose another name.':
                    err instanceof RangeError?'Remove a preset before saving another.':
                    err.message==='Invalid preset name.'?'Start with a letter or number. Use letters, numbers, spaces, parentheses, hyphens or underscores.':
                    action==='load'?'Preset unavailable or incompatible. Your settings are unchanged.':
                    'Could not access saved presets. Check browser storage and try again.';
            } finally { busy=false; update(); }
        }
        library.ontoggle=()=>{ if (library.open) manage('list'); };
        store.onclick=()=>manage('save');
        load.onclick=()=>manage('load');
        remove.onclick=()=>manage('remove');
    }
    resetFields();
    return {dock,reset:resetFields,snapshot,restore,sync,stopInspections,invalidateRoute,summary,macStatus,checkMac,folderB,originalFileB,originalTransportB,originalHLSB,
        transportRecall:()=>capabilities?.transportRecallVersion===1,open(base){
        // Inspecting a fresh form should preserve the current preset, trim and
        // sound choices. A saved tape has its own complete set of controls.
        if (visited) showPlan(summary());
        else {
            const previous=done.hidden;
            for (const [key,input] of Object.entries(controls)) input.value=base[key]??browserAVC[key]??defaults[key];
            build();
            choose.value='';
            done.hidden=previous;
        }
        if (desktop && !attempted) checkMac();
        else sync();
    }};
}

// Settings export is separate from recording a copy to a deck.
function downloadSettings(config) {
    requestDownload('settings.json',JSON.stringify(config,null,2)+'\n','application/json');
}
// The bundled Apple player can pass one local file to the system encoder.
// No source path, URL, encoder arguments, or permission to replace a deck
// crosses this boundary. Wait for each chunk before sending another.
async function recordOnApple(bridge,source,settings,signal,show,target,reviewMetadata) {
    const {container,bitrateKbps,keepAudio}=settings;
    const chunk=192*1024, parts=[];
    let id,closing;
    // A suspended WebView can lose a reply. Stop must release the dialog
    // even if AVAssetWriter is still unwinding. Never consume a late result.
    async function request(message,timeout=15000) {
        const cleanup=message.op==='close';
        if (!cleanup) signal.throwIfAborted();
        let timer,abort;
        const limit=new Promise((_,reject)=>{
            timer=setTimeout(()=>reject(Error('The device did not respond. Both decks are unchanged. Retry after the encoder stops.')),timeout);
            abort=()=>reject(signal.reason);
            if (!cleanup) signal.addEventListener('abort',abort,{once:true});
        });
        try { return await Promise.race([bridge.postMessage(message),limit]); }
        finally {
            clearTimeout(timer);
            signal.removeEventListener('abort',abort);
        }
    }
    const close=()=>{
        if (id && !closing) closing=request({op:'close',id},1500).catch(()=>{});
        return closing;
    };
    const fail=()=>Error('The local recording was incomplete. '+target+' is unchanged.');
    signal.addEventListener('abort',close,{once:true});
    try {
        signal.throwIfAborted();
        const ticket=await request({op:'start',codec:settings.codec,container,bitrateKbps,keepAudio,size:source.size});
        if (typeof ticket?.id!=='string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(ticket.id)) throw fail();
        id=ticket.id;
        for (let offset=0;offset<source.size;offset+=chunk) {
            signal.throwIfAborted();
            const bytes=new Uint8Array(await source.slice(offset,offset+chunk).arrayBuffer());
            signal.throwIfAborted();
            if (bytes.length!==Math.min(chunk,source.size-offset)) throw fail();
            let binary='';
            for (let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
            if (await request({op:'append',id,offset,base64:btoa(binary)})!==true) throw fail();
            show('reading','Preparing local copy · '+Math.ceil(100*(offset+bytes.length)/source.size)+'%');
        }
        signal.throwIfAborted();
        show('encoding','Encoding and checking the movie on this device…');
        let receipt, timer, finished=false, reviewing=false;
        const progress=async()=>{
            if (finished || signal.aborted) return;
            if (reviewing) { timer=setTimeout(progress,400); return; }
            try {
                const value=await request({op:'progress',id});
                if (finished || signal.aborted || !Number.isFinite(value) || value<0 || value>1) return;
                const verifying=value>=0.8;
                if (!reviewing) show(verifying?'checking':'encoding',verifying?'Checking encoded pictures and timing…':'Encoding on this device…',value*0.9);
                timer=setTimeout(progress,400);
            } catch { /* The encode promise still carries the final result. */ }
        };
        if (ticket.progress===true) timer=setTimeout(progress,400);
        let omittedMetadata=0;
        try {
            receipt=await request({op:'encode',id},300000);
            signal.throwIfAborted();
            if (receipt?.metadataTracks!==undefined) {
                const count=receipt.metadataTracks;
                if (!Number.isSafeInteger(count) || count<1 || Object.keys(receipt).length!==1) throw fail();
                const tracks=count===1?'1 timed metadata track':count+' timed metadata tracks';
                reviewing=true;
                const approved=await reviewMetadata(tracks);
                reviewing=false;
                signal.throwIfAborted();
                if (!approved) throw Error('Encoding cancelled. Check the current decks and try again.');
                receipt=await request({op:'omitMetadata',id},300000);
                omittedMetadata=count;
            }
        }
        finally { finished=true; clearTimeout(timer); }
        signal.throwIfAborted();
        const {bytes,frames,samples,width,height,firstVideoUs,videoEndUs,audioEndUs,hasAudio,audioChannels,videoKbps}=receipt || {};
        // Older Apple bridges only produced 48 kHz audio and omitted the rate.
        const {audioSampleRate=hasAudio?48000:0}=receipt || {};
        if (![bytes,frames,samples,width,height,firstVideoUs,videoEndUs,audioEndUs,videoKbps].every(Number.isSafeInteger) ||
            bytes<12 || bytes>64*1024*1024 || frames<1 || frames>3600 || videoKbps<1 ||
            width%2 || height%2 || Math.min(width,height)<16 || Math.min(width,height)>1080 || Math.max(width,height)>1920 ||
            firstVideoUs<0 || videoEndUs<=firstVideoUs || videoEndUs>120e6 ||
            typeof hasAudio!=='boolean' || (hasAudio ?
                !keepAudio || ![1,2].includes(audioChannels) || ![44100,48000].includes(audioSampleRate) ||
                samples<1 || samples>120*audioSampleRate || Math.abs(audioEndUs-samples/audioSampleRate*1e6)>1 ||
                audioEndUs<=firstVideoUs || audioEndUs>videoEndUs || videoEndUs-audioEndUs>250000 :
                samples!==0 || audioChannels!==0 || audioEndUs!==0 || audioSampleRate!==0)) throw fail();
        for (let offset=0;offset<bytes;offset+=chunk) {
            signal.throwIfAborted();
            const text=await request({op:'read',id,offset});
            signal.throwIfAborted();
            const length=Math.min(chunk,bytes-offset);
            if (typeof text!=='string' || text.length!==4*Math.ceil(length/3)) throw fail();
            const part=unpack(text);
            if (part.length!==length) throw fail();
            parts.push(part);
            show('loading','Opening the verified movie on '+target+'…',0.9+0.1*(offset+length)/bytes);
        }
        const name='VideoBench-'+width+'x'+height+'-'+bitrateKbps+'k.'+container;
        const file=new File(parts,name,{type:container==='mov'?'video/quicktime':'video/mp4'});
        if (file.size!==bytes) throw fail();
        return {file,receipt:{...receipt,audioSampleRate,omittedMetadata}};
    } finally {
        signal.removeEventListener('abort',close);
        await close();
    }
}

// The MP4 is a separate, smaller limit than the final TS. VBR can miss
// its target. Reserve 10% headroom and allow for copied AAC when estimating.
// Only the measured file can stop delivery. Never change the selected rate.
const transportMovieLimit=64*1048576;
function transportSizeAdvice(seconds,kbps,withSound,measured=0,partial=false) {
    const known=Number.isFinite(seconds) && seconds>0 && Number.isFinite(kbps) && kbps>=100;
    const allowance=withSound?256:0; // kb/s, independent of the terminal audio setting
    const budget=transportMovieLimit*0.9;
    const estimate=(kbps+allowance)*seconds*125;
    if (!measured && (!known || estimate<budget)) return '';
    // Show exact bytes if rounding would hide a small overrun.
    const actual=(measured/1048576).toFixed(1);
    const size=measured?
        (partial?'Encoded video alone reached ':'The temporary MP4 needs ')+
        (actual==='64.0'?measured.toLocaleString('en-US')+' bytes':actual+' MiB')+
        '. The MP4 limit is 64 MiB. Both decks are unchanged.':
        'Estimated MP4 size for '+Number(seconds.toFixed(3))+' s is '+(estimate/1048576).toFixed(1)+' MiB'+
        (withSound?' including an AAC allowance':'')+'. The temporary file may exceed 64 MiB.';
    // A large measured overshoot can require a lower target than duration alone suggests.
    const target=Math.floor(Math.min(kbps-1,budget/(seconds*125)-allowance,
        measured?kbps*budget/measured:Infinity)/100)*100;
    return size+(known && target>=100?' Try Video kb/s at '+target+' or lower.':
        ' Try a shorter clip.');
}

// This writer accepts only the checked MP4 produced by the local encoder.
// Keep the destination attached until the output also passes the receiver's scan.
async function prepareBrowserTS(movie,track,signal,expectedAudio,output='b',hls=false) {
    const unchanged=' '+output.toUpperCase()+' is unchanged.';
    const withSound=track.copiedAudio;
    signal.throwIfAborted();
    if (movie.size>transportMovieLimit)
        throw Error(transportSizeAdvice(track.videoSeconds,track.targetKbps,withSound,movie.size));
    const worker=new Worker(new URL('./engine/transport-output.js?v=e178b0de-studio1815',import.meta.url),{type:'module'});
    let timer,abort;
    let file;
    try {
        file=await new Promise((resolve,reject)=>{
            const fail=reason=>reject(new Error(reason+unchanged));
            abort=()=>reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
            timer=setTimeout(()=>fail('Transport export timed out.'),30000);
            worker.onerror=worker.onmessageerror=()=>fail('The local transport writer is unavailable.');
            worker.onmessage=({data})=>{
                if (data?.error) return fail(data.error);
                if (!(data?.bytes instanceof ArrayBuffer) || !data.bytes.byteLength ||
                    data.bytes.byteLength>96*1048576 || data.bytes.byteLength%188)
                    return fail('The transport stream is incomplete.');
                resolve(new File([data.bytes],movie.name.replace(/[.]mp4$/i,'')+'.ts',{type:'video/mp2t'}));
            };
            worker.postMessage({file:movie,withSound,videoCodec:'H.264'});
        });
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
        worker.terminate();
    }
    let archive;
    if (hls) {
        signal.throwIfAborted();
        const {localHlsDelivery}=await import('./hls-local.js');
        const bytes=new Uint8Array(await file.arrayBuffer());
        signal.throwIfAborted();
        try {
            archive=localHlsDelivery(bytes,track,file.name);
        } catch {
            throw Error('Cannot verify local HLS segment boundaries. Try a shorter clip or choose No audio.'+unchanged);
        }
        file=archive.file;
    }
    if (withSound) {
        // Packet continuity alone cannot detect a missing final AAC frame.
        // Read the actual TS back before the editor can commit it to either deck.
        const actual=await readTransportAAC(file,101,256,signal,{pid:257});
        if (!expectedAudio || actual.channels!==expectedAudio.channels || actual.hz!==expectedAudio.hz ||
            actual.sizes.length!==expectedAudio.sizes.length || actual.bytes.length!==expectedAudio.bytes.length ||
            !actual.sizes.every((n,i)=>n===expectedAudio.sizes[i]) ||
            !actual.bytes.every((n,i)=>n===expectedAudio.bytes[i]))
            throw Error('AAC audio changed during transport.'+unchanged);
        if ((actual.language??null)!==(expectedAudio.language??null))
            throw Error('The AAC language tag changed during transport.'+unchanged);
    }
    const install=await meter.prepareDelivery(output,file,withSound,signal);
    return {file,install,archive};
}

// The full-file editor has its own progress meter. Use the transport
// receiver to check the finished TS before changing any tape or deck.
const checkDeliveryB=(file,signal,checkedFullFile=false)=>meter.prepareDelivery('b',file,true,signal,{checkedFullFile});

async function privateMPEG2Take(movie,signal) {
    const worker=new Worker(new URL('./mpeg2-worker.js',import.meta.url),{type:'module'});
    let file;
    try {
        file=await new Promise((resolve,reject)=>{
            signal.throwIfAborted();
            signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
            worker.onerror=worker.onmessageerror=()=>reject(Error('MPEG-2 worker failed.'));
            worker.onmessage=({data})=>data.file instanceof File ? resolve(data.file) :
                reject(Error(data.error || 'Missing MPEG-2 take.'));
            worker.postMessage({file:movie,kbps:2500});
        });
    } finally { worker.terminate(); }
    signal.throwIfAborted();
    // prepareDelivery requires AVC. Use its detached scan before committing B.
    const {data:d,byPID}=await meter.scan('b',file,null,false,{signal});
    const [program]=d.programs;
    if (d.packets*188!==file.size || d.tail_bytes || d.cc || d.tei || d.invalid || d.crc ||
        d.duplicates || d.errors.some(Boolean) || d.programs.length!==1 || program.program!==101 ||
        program.pmt!==4096 || program.pcr!==256 || program.streams.length!==2 ||
        ![0,4096,256,257].every(pid=>byPID.get(pid)?.packets>0) ||
        !program.streams.some(t=>t.kind==='video' && t.pid===256 && t.codec==='MPEG-2') ||
        !program.streams.some(t=>t.kind==='audio' && t.pid===257 && t.codec==='AAC'))
        throw Error('MPEG-2 TS packet or program check failed.');
    return file;
}

function mountEncoderEditor(selectDeckFiles) {
    const dialog=$('encoder-view'), close=$('encoder-close'), editor=$('encoder-editor');
    if (!dialog || !close || !editor) return;
    const node=(tag,cls='',text='')=>{
        const el=document.createElement(tag);
        if (cls) el.className=cls;
        el.textContent=text;
        return el;
    };
    const button=text=>Object.assign(node('button','console-key',text),{type:'button'});
    const field=(box,title,control)=>{
        const label=node('label','',title);
        control.setAttribute('aria-label',title);
        label.append(control);
        box.append(label);
        return control;
    };
    const number=(box,label,min,max,value='',placeholder='')=>field(box,label,
        Object.assign(node('input'),{type:'number',inputMode:'numeric',min,max,step:1,value,placeholder}));
    const select=(box,label,items)=>{
        const control=field(box,label,node('select'));
        for (const item of items) {
            const [value,text]=Array.isArray(item) ? item : [item,item];
            control.add(new Option(text,value));
        }
        return control;
    };
    const source=button('');
    source.className='source-key';
    source.id='encoder-source';
    source.append(node('b','','A'),node('span'));
    const intro=node('div','direct-sources');
    const decks=[['a','A'],['b','B']];
    const from=select(intro,'From',decks), to=select(intro,'To',decks);
    from.id='encoder-from';
    to.id='encoder-to';
    to.value='b';
    const standard=()=>from.value==='a' && to.value==='b';
    const originDeck=()=>from.value.toUpperCase();
    const destination=()=>to.value.toUpperCase();
    intro.append(source);
    const demoMaster=button('Load demo master');
    demoMaster.id='encoder-demo';
    demoMaster.onclick=async()=>{
        if(task || job || files.a || packetOnly.a) return;
        const controller=new AbortController();
        job=controller;
        busy(true);
        stop.disabled=false;
        meter.reset('Opening the demo master…');
        try {
            const [master]=await loadReel('master',controller.signal,true);
            if(!controller.signal.aborted && dialog.open && !files.a && !packetOnly.a) {
                selectDeckFiles('a',[master]);
                meter.reset('Demo master in A. Choose a preset or plan a recipe.');
            }
        } catch {
            meter.reset(controller.signal.aborted?'Cancelled.':'Could not open the demo master. Reload the player and retry.');
        } finally {job=null;busy(false);}
    };
    const profiles=node('div','direct-profiles');
    const choices=desktop ? ['CRF 28','CRF 22','CRF 17'] : ['1.5 Mb/s','4 Mb/s','8 Mb/s'];
    const simple=['Smaller file','Balanced','Fine detail'].map((name,i)=>{
        const b=button('');
        b.append(node('strong','',name),node('small','',choices[i]));
        b.onclick=()=>setProfile(i);
        profiles.append(b);
        return b;
    });
    const label=node('p','direct-title','H.264 · Source size · Video only');
    const advanced=node('details');
    advanced.id='encoder-help';
    const topics=node('summary'), tips=node('small');
    advanced.append(topics,tips);
    const interval=node('div','encoder-fields'), picker=node('div','encoder-switch');
    const start=number(interval,'Start (s)',0,2147483647,0);
    const seconds=number(interval,'Length (s)',1,2147483647,'','To end');
    const current=select(picker,'Variant',[]), add=button('Add'), remove=button('Remove');
    add.title='Copy this variant into a new slot';
    picker.append(add,remove);
    const variants=[], actions=node('div','encoder-actions'), download=button('Export settings');
    const direct=button('Encode A → B'), stop=button('Stop encoding'), note=node('output');
    const preflight=node('p'), recover=button('');
    recover.id='encoder-recover';
    recover.hidden=true;
    recover.setAttribute('aria-describedby','encoder-preflight');
    preflight.id='encoder-preflight';
    preflight.tabIndex=-1;
    preflight.setAttribute('role','status');
    direct.id='encoder-run';
    direct.setAttribute('aria-describedby',preflight.id);
    const savePartial=button('Stop and save partial MP4');
    savePartial.id='encoder-save-partial';
    savePartial.hidden=true;
    stop.id='encoder-stop';
    stop.hidden=true;
    note.id='encoder-status';
    const meter=encoderMeter(note,node,destination);
    note.setAttribute('aria-live','polite');
    const plan=Object.assign(node('input'),{type:'checkbox',id:'encoder-plan'});
    const toggle=node('label','direct-plan');
    toggle.append(plan,document.createTextNode('Export an FFmpeg recipe instead of encoding here'));
    plan.setAttribute('aria-controls','encoder-help');
    plan.onchange=()=>{if (plan.checked) advanced.open=true;};
    toggle.hidden=!!desktop;
    const extra=node('div','encoder-options');
    extra.append(interval,picker);
    const pairFields=node('div','encoder-fields');
    const second=number(pairFields,'Second target (kb/s)',1,20000,'','Optional');
    second.id='second-bitrate';
    const copyAudio=Object.assign(node('input'),{type:'checkbox',id:'encoder-copy-audio',checked:true});
    const audioBox=node('div','program-sound');
    audioBox.hidden=true;
    const tsAudio=select(audioBox,'Audio to keep',[]);
    tsAudio.id='encoder-ts-audio';
    const tsNotice=node('p');
    tsNotice.id='encoder-ts-notice';
    tsNotice.setAttribute('role','status');
    tsAudio.setAttribute('aria-describedby',tsNotice.id);
    audioBox.append(tsNotice);
    let audioSource;
    const keepSound=node('label','direct-plan');
    keepSound.append(copyAudio,document.createTextNode('Keep original audio when compatible (AAC)'));
    advanced.append(keepSound,extra,pairFields,download);
    const hint=node('p','encoder-hint');
    const done=node('div','vm-actions');

    // Keep applied options distinct from values independently read from the
    // output. In particular, a probe cannot recover the original CRF or preset.
    function nativeReadback(receipt) {
        const names=['Video','Rate','Preset','Pixel format','Size','Timing','GOP','Audio'];
        const valid=value=>typeof value==='string' && /^[ -~]{1,128}$/.test(value);
        if (receipt?.schema!=='videobench.encode-check.v1' || Object.keys(receipt).length!==2 ||
            !Array.isArray(receipt.rows) || receipt.rows.length!==names.length ||
            !names.every((name,i)=>{
                const row=receipt.rows[i];
                return row?.option===name && Object.keys(row).length===5 &&
                    [row.requested,row.resolved,row.observed].every(valid) &&
                    (row.status==='match' || row.status==='info' || (row.status==='warning' && name==='Timing'));
            })) throw Error('Could not verify the encoder settings. '+destination()+' is unchanged.');
        // The sweep worker calls its single input A. Only the player knows
        // which deck supplied it. Keep the original receipt intact.
        const rows=receipt.rows.map(row=>({...row}));
        rows[5].requested=rows[5].requested.replace(/^A (?=\d+ s )/,originDeck()+' ');
        return rows;
    }
    function outputCheck(rows,label) {
        const box=node('details','encoder-check');
        const warning=rows.find(row=>row.status==='warning');
        box.open=!!warning;
        box.append(node('summary','',label+(warning?' · Check '+warning.option.toLowerCase():' · Output details')));
        const list=node('dl');
        for (const {option,requested,resolved,observed,status} of rows) {
            const entry=node('div',status==='warning'?'check-warning':'');
            entry.append(node('dt','',option));
            for (const [name,value] of [['Requested',requested],['Applied',resolved],['Measured',observed]]) {
                const item=node('dd');
                item.append(node('span','',name),document.createTextNode(value));
                entry.append(item);
            }
            list.append(entry);
        }
        box.append(list);
        return box;
    }
    function measuredRate(bps,target) {
        if (!bps) return 'Video bitrate unverified';
        const delta=target?100*(bps/(1000*target)-1):0;
        return (bps/1000).toFixed(1)+' kb/s video average'+(target?
            ' · '+(delta>0?'+':'')+delta.toFixed(1)+'% vs target':'');
    }
    // Compare timed samples on the movie timeline, never cue contents.
    // An omitted track, a burn-in and embedded captions are different cases.
    function captionReadback(source,output,whole) {
        const text=tracks=>tracks.filter(t=>t.kind==='text');
        const a=text(source),b=output && text(output);
        const count=n=>n+' text track'+(n===1?'':'s');
        const row={option:'Captions',requested:source.length?count(a.length)+' on '+originDeck():'Source unverified',
            resolved:'Separate text tracks only',observed:'Timing unverified'};
        if (!output) return row;
        if (!b.length) return {...row,status:a.length?'warning':'info',
            observed:'No text track · Embedded timing unverified'};
        const before=a[0]?.presentation,after=b[0].presentation;
        if (!whole || a.length!==1 || b.length!==1 || a[0].codec!==b[0].codec ||
            !before?.samples || !after?.samples) return {...row,observed:count(b.length)+' · Timing unverified'};
        const same=before.samples.length===after.samples.length && before.end===after.end &&
            before.samples.every((us,i)=>us===after.samples[i]);
        return {...row,status:same?'match':'warning',observed:after.samples.length+
            ' text samples · Times '+(same?'match ':'differ from ')+originDeck()+' · Wording unchecked'};
    }
    function soundWindow(source,output,whole,index=0) {
        const sound=tracks=>tracks.filter(t=>t.kind==='audio');
        const a=sound(source)[index]?.presentation,b=sound(output);
        if (output.length && !b.length) return 'No audio track';
        const clock=b[0]?.presentation;
        if (b.length!==1 || !clock) return 'Audio timing unverified';
        const span=(clock.start/1000).toFixed(2)+'–'+(clock.end/1000).toFixed(2)+' ms';
        if (!whole || !a) return span+' · Offset vs '+originDeck()+' unverified';
        const delta=t=>((clock[t]-a[t])/1000).toFixed(2);
        return span+' · Start '+delta('start')+' ms, end '+delta('end')+' ms vs '+originDeck();
    }
    function deliveryReadback(settings,source,output,imported) {
        const video=tracks=>tracks.filter(t=>t.kind==='video');
        const original=video(source)[+settings.videoIndex||0], tracks=video(output);
        const movie=tracks.length===1?tracks[0]:null;
        const whole=!+settings.trimStart && !+settings.trimLength;
        const size=settings.size, fps=settings.fps, target=+settings.bitrate;
        const [n,d=1]=String(fps).split('/').map(Number);
        const average=fps==='source'?(whole?original?.fps:null):n/d;
        const different=movie && average && movie.fps.toFixed(3)!==average.toFixed(3);
        const dimensions=t=>t.width+' × '+t.height;
        const cropped=['Left','Right','Top','Bottom'].some(k=>+settings['crop'+k]);
        const expected=size==='source'?(original && !cropped?dimensions(original):null):size?.replace('x',' × ');
        const mismatch=movie && expected && dimensions(movie)!==expected;
        if (mismatch && !imported && size!=='source' && !['ts','hls'].includes(settings.container))
            throw Error('Expected '+expected+', received '+dimensions(movie)+'. B is unchanged.');
        const applied=imported?'External file · Unverified':'FFmpeg';
        const request=target?target+' kb/s':settings.crf?'CRF '+settings.crf:'No bitrate target';
        return [
            {option:'Size',requested:expected || size || 'Unspecified',resolved:applied,
                observed:movie?dimensions(movie)+(mismatch?' · Differs':''):'Size unverified',status:mismatch?'warning':'info'},
            {option:'Timing',requested:average?average.toFixed(3)+' fps':fps || 'Unspecified',resolved:applied,
                observed:movie?movie.fps.toFixed(3)+' fps average · Individual timestamps unverified':'Frame rate unverified',
                status:different?'warning':'info'},
            {option:'Rate',requested:request,resolved:applied,observed:measuredRate(movie?.bps,target)},
            {option:'Audio',requested:settings.audio?.toUpperCase() || 'Unspecified',resolved:applied,
                observed:soundWindow(source,output,whole,+settings.audioIndex||0)},
            captionReadback(source,output.length?output:null,whole)
        ];
    }
    function recordingWindow(trim,recorded=false) {
        const seconds=n=>Number(n.toFixed(3))+' s';
        const count=n=>n.toLocaleString('en-US');
        const part=seconds(trim.seconds)+' ('+count(trim.frames)+' of '+count(trim.sourceFrames)+' frames)';
        return (recorded?destination()+' contains the first '+part+'.':'Only the first '+part+' will be recorded to '+destination()+'.')+
            (from.value===to.value?' The full '+seconds(trim.sourceSeconds)+' original '+(recorded?'is':'will be')+' off this deck.':
                ' The full '+seconds(trim.sourceSeconds)+' original stays on '+originDeck()+'.');
    }
    function showRecordingWindow(trim) {
        if (!trim) return;
        // Keep the rest of the original out of the gap count.
        setAnalysisLength(String(Math.max(1,Math.floor(trim.seconds*1000))/1000));
        const receipt=node('p');
        receipt.id='record-trim';
        receipt.textContent=recordingWindow(trim,true);
        done.prepend(receipt);
    }
    function browserReadback(track,options,keepAAC,source) {
        const profile=value=>value==='auto'?'Automatic':value[0].toUpperCase()+value.slice(1);
        const codec=options.codec==='av1'?'AV1':options.codec==='hevc'?'HEVC':'H.264';
        const av1=options.codec==='av1', index=track.av1Level;
        let level=av1?' · Level '+(2+Math.floor(index/4))+'.'+(index%4)+' · 8-bit 4:2:0 · Limited BT.709':'';
        if (options.codec==='hevc') {
            // readTrack derives this identifier from the saved MP4 hvcC. The
            // encoder can signal a lower level than the WebCodecs request.
            const tag=/^hvc1\.1\.[0-9A-F]+\.([LH])(\d{1,3})(?:\.|$)/.exec(track.codec);
            const idc=Number(tag?.[2]);
            const known=[30,60,63,90,93,120,123,150,153,156,180,183,186].includes(idc) &&
                (tag[1]==='L' || idc>=120);
            level=(known?' · MP4 Level '+(idc/30).toFixed(1):' · MP4 level unknown')+
                ' · 8-bit 4:2:0 · Limited BT.709';
        }
        return [
            {option:'Video',requested:codec+' '+(options.container??'mp4').toUpperCase()+' · '+(av1?'Main':profile(options.profile??'auto')),
                resolved:'WebCodecs · '+track.container.toUpperCase(),observed:profile(track.profile)+level+' · '+track.codec},
            {option:'Rate',requested:options.bitrate_kbps+' kb/s'+(options.bitrateMode?' constant video':''),
                resolved:track.targetKbps+' kb/s target'+(track.requestedBitrateMode?' · WebCodecs constant request':''),
                observed:measuredRate(track.videoBps,options.bitrate_kbps)+' · '+track.bytes.toLocaleString()+' bytes total'},
            {option:'Size',requested:options.sourceSize?'Source':options.width?options.width+' × '+options.height:'Auto',
                resolved:track.width+' × '+track.height,observed:track.width+' × '+track.height+' · Verified in '+track.container.toUpperCase()},
            ...(options.gop?[{option:'GOP',requested:options.gop+' frames',resolved:'Maximum keyframe interval',
                observed:track.maxGop+' frames'}]:[]),
            {option:'Timing',requested:options.fps?options.fps+' fps':'Source timestamps',resolved:options.fps?'Drop or repeat pictures · Keep duration':'Keep presentation times',
                observed:track.frames+(av1?' decoded frames':' frames')+' · '+track.fps.toFixed(3)+' fps average'+
                    (track.requestedFps?' · '+track.dropped+' dropped · '+track.repeated+' repeated':' · Timestamps match')},
            {option:'Audio',requested:keepAAC?'Keep compatible AAC':'Video only',resolved:track.copiedAudio?'AAC passthrough':'Video only',
                observed:track.copiedAudio?'AAC · '+track.audioHz+' Hz · '+track.channels+' ch · '+
                    track.audioPackets+' packet times and edits match · '+track.audioStartMs.toFixed(2)+'–'+
                    track.audioEndMs.toFixed(2)+' ms':'No audio track'},
            // The browser writer verifies the absence of separate text tracks.
            captionReadback(source,[],!track.trim)
        ];
    }
    const compare=button('Analyze'), quality=button('Run VMAF');
    compare.classList.add('manual-analyze');
    const back=button('Back to bench'), handoff=node('p','record-handoff');
    back.id='record-return';
    back.onclick=()=>{
        dialog.close();
        if (result) $('tab-report').click();
    };
    handoff.id='record-handoff';
    handoff.setAttribute('role','status');
    // Only a new source or successful encode can arm this close. Saving a
    // pair, choosing VMAF, or explicitly starting analysis takes precedence.
    let changedDeck=false, reviewNumber=0, savedForScore=null;
    // The encoder has committed the output, set its cue and released its resources.
    // Start the usual analysis exactly once. Its report, VMAF policy, Stop
    // control and saved results are the same as for a manually loaded pair.
    function reviewRecording(receipt='',hlsFromB=false) {
        changedDeck=false;
        const automatic=$('auto-preview').checked && !hasLiveInput();
        const solo=!files.a || !files.b;
        const skipped=!solo && queueVmaf.disabled && overrides.get('vmaf')!==false ?
            ' VMAF skipped. '+$('options-note').textContent : '';
        const review=++reviewNumber;
        back.hidden=!automatic;
        back.textContent='Back to bench';
        compare.hidden=automatic;
        quality.hidden=solo || automatic || queueVmaf.checked || queueVmaf.disabled;
        handoff.hidden=false;
        if (!automatic) {
            // Replacing the original B switches to Quick and hides delivery feedback.
            if (hlsFromB && receipt) done.prepend(node('p','record-handoff',receipt+'B uses the MP4 review copy.'));
            handoff.textContent=!solo && queueVmaf.checked?'Analyze to include VMAF.':'Ready for analysis.'+skipped;
            return;
        }
        if (!desktop && document.hidden) {
            handoff.textContent='Return to the bench to start analysis.';
            changedDeck=true;
            return;
        }
        handoff.textContent=solo?'Analyzing deck '+destination()+'…':
            'Analyzing A and B…'+(queueVmaf.checked && !queueVmaf.disabled?' VMAF follows.':'');
        // Automatic analysis hides the delivery controls, including their feedback.
        if (receipt) done.prepend(node('p','record-handoff',receipt+'B uses the MP4 review copy.'));
        dialog.classList.add('record-review');
        dialog.scrollTop=0;
        source.disabled=from.disabled=to.disabled=true;
        const update=()=>{
            if (review!==reviewNumber || !dialog.open) return;
            if (result) {
                const [a,b]=result.sequences.map(rows=>rows.length);
                const n=result.pairs.length;
                handoff.textContent=solo?'Analysis ready in Report. Deck '+destination()+' · '+(a+b).toLocaleString('en-US')+' preview pictures.':
                    'Comparison ready in Report. '+n.toLocaleString('en-US')+
                    ' preview pairs · Unpaired A '+(a-n)+' · B '+(b-n)+'.'+skipped;
                back.textContent='View report';
            } else handoff.textContent='Analysis stopped. '+$('status').textContent;
        };
        const finish=()=>{
            document.removeEventListener('benchmeasured',update);
            update();
        };
        document.addEventListener('benchmeasured',update);
        void run(false,solo,null,true).then(finish,finish);
        done.scrollIntoView({block:'nearest'});
    }
    dialog.addEventListener('close',()=>{
        ++reviewNumber;
        dialog.classList.remove('record-review');
        if (changedDeck && !task && !result && !movie) previewOnLoad();
        else if (savedForScore) scoreSavedPair(savedForScore);
        savedForScore=null;
        changedDeck=false;
    });
    done.append(handoff,back,compare,quality);
    done.classList.add('encode-done');
    done.hidden=true;
    actions.append(direct,savePartial,stop);
    const options=node('details','encoder-advanced'), disclosure=node('summary','',desktop?'Advanced settings · Broadcast & streaming':'Advanced settings · Record in this browser');
    options.id='delivery-options';
    disclosure.id='delivery-mode';
    const output=node('div','delivery-output');
    output.hidden=true;
    const useSimple=button('Quick settings');
    useSimple.id='encoder-simple';
    useSimple.hidden=true;
    let planLabel='';
    const restoreQuick=button('Reset to H.264');
    restoreQuick.id='encoder-defaults';
    const guide=node('p','encoder-path');
    const limits=node('details','encoder-limits');
    limits.append(node('summary','','Supported sources & limits'),hint);
    const quickBox=node('div'), deliveryBox=node('section');
    quickBox.id='quick-panel';
    deliveryBox.id='delivery-panel';
    options.append(disclosure,deliveryBox);
    const appleBridge=!desktop && window.webkit?.messageHandlers?.videoBenchRecord;
    const appleAvailable=typeof appleBridge?.postMessage==='function';
    const appleTSTrial=appleAvailable && (
        document.querySelector('meta[name="videobench-private-apple-ts"]')?.content==='trial' ||
        (appleFileDecoder() && !!document.querySelector('meta[name="videobench-transport"][content="e178b0de"]')));
    const appleTSChoice='apple-h264-ts', appleHlsChoice='apple-h264-hls';
    const appleHevcChoice='apple-hevc-ts', appleHevcHlsChoice='apple-hevc-hls';
    const appleNativeHevc=appleTSTrial && appleFileDecoder() && encoderFeature('private-hevc',appleAvailable);
    const appleNativeHls=appleTSTrial && appleFileDecoder() &&
        !!document.querySelector('meta[name="videobench-local-hls"][content="apple-trial"]');
    const engine=select(quickBox,'Encoder',[
        ['browser','Browser · Advanced settings'],
        ['apple-h264-mp4','On device · H.264 MP4'],
        ...(catalystAV1Available()?[['apple-av1-mp4','On device · AV1 MP4 (software)']]:[]),
        ...(appleTSTrial?[[appleTSChoice,'On device · H.264 TS (AAC required)']]:[]),
        ...(appleNativeHls?[[appleHlsChoice,'On device · H.264 HLS (AAC required)']]:[]),
        ['apple-hevc-mp4','On device · HEVC MP4'],
        ...(appleNativeHevc?[[appleHevcChoice,'On device · HEVC TS (AAC required)'],
            [appleHevcHlsChoice,'On device · HEVC HLS fMP4 (48 kHz AAC)']]:[]),
        ['apple-h264-mov','On device · H.264 MOV'],['apple-hevc-mov','On device · HEVC MOV']
    ]);
    engine.id='record-engine';
    const av1Option=engine.querySelector('option[value="apple-av1-mp4"]');
    const appleHlsOption=engine.querySelector('option[value="'+appleHlsChoice+'"]');
    const appleHevcOption=engine.querySelector('option[value="'+appleHevcChoice+'"]');
    const appleHevcHlsOption=engine.querySelector('option[value="'+appleHevcHlsChoice+'"]');
    const appleTSOption=engine.querySelector('option[value="'+appleTSChoice+'"]');
    engine.parentElement.hidden=!appleAvailable;
    quickBox.append(guide,profiles,label,restoreQuick,advanced,toggle);
    const savedCopies=node('div','vm-actions');
    function forgetCopies() {
        savedCopies.hidden=true;
        savedCopies.replaceChildren();
    }
    forgetCopies();
    dialog.addEventListener('close',forgetCopies);
    // The original belongs to the selected B, independent of the next encode settings.
    const originalB=node('div','vm-actions');
    let originalCurrent;
    function clearOriginalB() {
        originalCurrent=null;
        originalB.hidden=true;
        originalB.replaceChildren();
    }
    clearOriginalB();
    dialog.addEventListener('close',clearOriginalB);
    function bindOriginalTransportB(movie,ticket,control,hevc) {
        const identity=deckId.b, selection=selected.b;
        const save=button('Save original TS'), note=node('p','record-handoff',hevc?'B playback only · HEVC MP4 review · HEVC original TS':'B playback only · MP4 review');
        const current=()=>originalCurrent===current && (!control || (lastDelivery===control && !control.signal.aborted)) && identity===deckId.b && selection && selection===selected.b &&
            localFiles.b===movie && files.b===movie && !fromURL.b;
        originalCurrent=current;
        save.disabled=!current();
        save.onclick=async()=>{
            if (save.disabled || job || !current()) return;
            save.disabled=true;
            let result;
            try { result=await desktop.postMessage({op:'saveOriginalTS',side:'b',ticket}); }
            catch { /* Never substitute the playback MP4. */ }
            if (!current()) return;
            note.textContent=result===true?'Original TS saved.':result===false?'Save canceled.':
                result==='exists'?'Choose a different folder.':result==='changed'?'B changed.':'Could not save the original TS.';
            save.disabled=result==='changed';
            if (save.disabled && transportReviews.has(movie)) originalTransports.delete(selection);
        };
        originalB.replaceChildren(save,note);
        originalB.hidden=!current();
    }
    // Playback is the last check. Keep already muxed, verified copies
    // available for export without selecting an unplayable copy or re-encoding.
    async function openCopy(file,signal,track,progress,current,earlier=[]) {
        try {
            if (av1Playback.has(file)) {
                if (!track?.codec?.startsWith('av01.') || track.bytes!==file.size) throw Error('AV1 file changed.');
                const review=av1Playback.get(file);
                await verifyDeliveryPicture(review.file,signal,{...review.track,av1ReviewOf:file},progress,destination(),current);
                return file;
            }
            return await verifyDeliveryPicture(file,signal,track,progress,destination(),current);
        }
        catch (error) {
            if (!track || track.appleCodec==='av1' || signal.aborted || !current() || track.bytes!==file.size) throw error;
            const completed=[...earlier,file];
            for (const [i,copy] of completed.entries()) {
                const label=copy.type==='video/quicktime'?'MOV':'MP4';
                const save=button('Save '+label+(completed.length>1?' '+(i+1):''));
                save.onclick=()=>saveCopy(copy);
                savedCopies.append(save);
            }
            savedCopies.hidden=false;
            savedCopies.scrollIntoView({block:'nearest'});
            throw Error('Recording finished. '+error.message+' Save the completed '+(completed.length>1?'copies':'copy')+' below before closing.');
        }
    }
    // The result and any recovery button can grow while Advanced is being pressed.
    editor.append(intro,demoMaster,quickBox,audioBox,options,useSimple,preflight,recover,limits,meter.panel,output,savedCopies,originalB,done,actions);
    let refreshMPEG2;
    if (encoderFeature('private-mpeg2',appleAvailable)) {
        const run=button('Encode MPEG-2 TS → B · 2.5 Mbps'), save=button('Save original MPEG-2 TS');
        const box=node('div'), info=node('p');
        info.setAttribute('role','status');
        run.id='mpeg2-run';
        save.id='mpeg2-save';
        save.hidden=true;
        const requirements=node('p','','Local MP4 only · 16 bytes to 64 MiB · One progressive H.264 (avc1) video, I/P only, 8-bit 4:2:0 limited BT.709, and one stereo AAC track. Upright video with explicit 1:1 pixel aspect ratio, even dimensions from 16×16 to 1280×720. Keeps source size and constant frame rate (24000/1001, 24, 25, 30000/1001 or 30 fps). MPEG-2 target 2.5 Mbps, AAC copied, TS up to 96 MiB. Compatibility checked during conversion.');
        box.append(requirements,run,save,info);
        // Program selection assigns a new deck ID after the initial TS scan.
        syncPrivateMPEG2Save=()=>{
            const record=recordings.b, file=record?.file, id=deckId.b;
            const current=()=>recordings.b===record && deckId.b===id && record?.file===file &&
                record?.video===file && files.b===file && record?.selection?.program===101 &&
                record.selection.pid===256 && privateMPEG2Files.has(file);
            if (!current()) {
                if (!save.hidden) info.textContent='';
                save.hidden=true;
                save.onclick=null;
                return;
            }
            save.hidden=false;
            save.onclick=()=>{
                if (current()) downloadClip(file,box);
            };
        };
        actions.before(box);
        const eligible=file=>engine.value==='browser' && dialog.open && !task && !job && !proposal && !filePanel &&
            !plan.checked && to.value==='b' && local() && file instanceof File &&
            /[.]mp4$/i.test(file.name) && file.size>=16 && file.size<=64*1048576 &&
            !isTransportPreview(file) && tapeSet.planTS(from.value,file);
        refreshMPEG2=()=>{
            requirements.hidden=run.hidden=engine.value!=='browser';
            run.disabled=!eligible(localFiles[from.value]);
        };
        run.title=requirements.textContent;
        run.onclick=async()=>{
            const side=from.value, movie=localFiles[side], take=eligible(movie), ids={...deckId};
            if (!take || (take.replace && !confirm('Load MPEG-2 TS on B and keep the previous take?'))) return;
            const control=job=new AbortController();
            const current=()=>dialog.open && job===control && !task && !filePanel &&
                side===from.value && to.value==='b' && localFiles[side]===movie &&
                ids.a===deckId.a && ids.b===deckId.b && take.valid();
            const watch=setInterval(()=>{if (!current()) control.abort();},150);
            const dismiss=()=>control.abort();
            dialog.addEventListener('close',dismiss);
            try {
                busy(true);
                stop.disabled=false;
                info.textContent='Encoding MPEG-2 TS…';
                const file=await privateMPEG2Take(movie,control.signal);
                control.signal.throwIfAborted();
                if (!current()) throw Error('Decks changed. MPEG-2 take discarded.');
                take.adopt(file);
                privateMPEG2Files.add(file);
                rememberRecording(file,ids[side],'b');
                scanRecording('b',file,{manual:true,preferred:{program:101,pid:256}});
                info.textContent='B · MPEG-2 TS · Program 101 · Video 256 · AAC 257. Packet analysis available. MPEG-2 playback depends on decoder support.';
            } catch(error) {
                info.textContent=control.signal.aborted?'MPEG-2 encoding cancelled.':error.message;
            } finally {
                clearInterval(watch);
                dialog.removeEventListener('close',dismiss);
                if (job===control) job=null;
                meter.reset();
                busy(false);
            }
        };
    }
    // Keep the whole-file, fixed profile separate from short deck replacements.
    const fileMode=!desktop && !appleAvailable && longFilePreview;
    const canRetain=fileMode && typeof Blob.prototype.stream==='function' && typeof Response==='function';
    const saveLong=button('Full file · MPEG-TS or HLS ZIP…');
    saveLong.id='file-ts-open';
    saveLong.hidden=true;
    let filePanel=null, request=0;
    const fileOption=node('div','file-delivery-choice');
    let fileChoiceFor=null;
    const fileRoute=node('select');
    fileRoute.id='file-ts-route';
    fileRoute.setAttribute('aria-label','Full file H.264 encoding');
    fileRoute.style.cssText='width:100%;max-width:100%;min-width:0;font:inherit';
    fileRoute.add(new Option('Custom fps · 720p or 1080p','native'));
    fileRoute.add(new Option('Original fps · 1080p','standard'));
    if(fileMode){
        const note=node('span','','H.264 with AAC. ' +
            (canRetain?'Review the destination before encoding.':'Both decks stay loaded.'));
        note.id='file-ts-choice-note';
        saveLong.setAttribute('aria-describedby',note.id);
        fileOption.hidden=true;
        fileOption.append(fileRoute,saveLong,note);
        intro.after(fileOption);
        deliveryBox.addEventListener('change',event=>{
            if(event.target.id!=='delivery-preset')return;
            requestAnimationFrame(()=>{
                if(!dialog.open || fileOption.hidden || !options.open || filePanel || !deliveryBox.contains(fileOption))return;
                const box=dialog.getBoundingClientRect(), rect=fileOption.getBoundingClientRect();
                if(rect.top<box.top+74 || rect.bottom>box.bottom-230)
                    dialog.scrollTop+=rect.top-box.top-Math.min(166,box.height*.27);
            });
        });
    }
    function exitFilePanel(){
        request++;
        filePanel=null;
        editor.hidden=false;
        if(dialog.open){
            refresh();
            if(!saveLong.hidden)saveLong.focus();
            else close.focus();
        }
    }
    saveLong.onclick=async()=>{
        if(!dialog.open || job || task || filePanel || saveLong.disabled || saveLong.hidden)return;
        const mine=++request, side=from.value, movie=localFiles[side], ids={...deckId};
        const route=fileRoute.value, native=route==='native', target=to.value;
        const localMOV=native && /[.]mov$/i.test(movie.name);
        if(native && (fileChoiceFor!==movie || fileRoute.hidden))return;
        // Reserve a place only for a route that can retain the result safely.
        const plan=canRetain && to.value==='b' && tapeSet.planTS(side,movie);
        let adopted=null,installing=false;
        // After a same-deck commit, B holds the output. The previous input
        // is still owned by the working tape and may be selected again.
        const current=()=>mine===request && to.value===target && fileRoute.value===route && dialog.open && !job && !task && side===from.value &&
            (!plan || to.value==='b') && (adopted ?
                deckId.a===ids.a && (installing || recordings.b?.file===adopted) :
                localFiles[side]===movie && !fromURL[side] && sides.every(s=>ids[s]===deckId[s]));
        const managed=plan && {
            previous:plan.previous,
            valid:()=>current() && plan.valid() && !task && !job,
            confirm:()=>current() && plan.valid() && (!plan.replace ||
                confirm('Load the checked TS on B? Keep the previous B in the working tape.')),
            async prepare(stage,signal,height=1080,large=false){
                const file=new File([stage],'VideoBench-'+side.toUpperCase()+'-'+height+'p.ts',{type:'video/mp2t'});
                let install;
                try{ install=await checkDeliveryB(file,signal,large && native); }
                catch(error){
                    // Only a capability refusal can leave a verified, save-only TS.
                    // Corruption, unknown failures and stale jobs must stay blocked.
                    signal.throwIfAborted();
                    if(error?.name!=='NotSupportedError' || !current() || !plan.valid())throw error;
                    return null;
                }
                return release=>{
                    signal.throwIfAborted();
                    if(!current())throw Error('The selected decks changed.');
                    plan.adopt(file);
                    if(large && release)transferOwners.set(file,release);
                    adopted=file;
                    rememberRecording(file,ids[side],'b');
                    installing=true;
                    try{scanRecording('b',file,{manual:true,install});}
                    finally{installing=false;}
                };
            }
        };
        saveLong.disabled=true;
        try{
            const [{openFileDelivery},{requestedRate}]=await Promise.all([
                native?import('./native-ts/panel.mjs'):import('./file-ts/panel.mjs'),import('./quick-encode.js?v=studio1815')]);
            if(!current() || saveLong.hidden)return;
            filePanel=openFileDelivery({dialog,movie,side,current,exit:exitFilePanel,managed,requestedRate,localMOV});
            editor.hidden=true;
            dialog.scrollTop=0;
            filePanel.start();
        }catch{
            if(current()){
                filePanel?.dismiss(true);
                editor.hidden=false;
                meter.reset('File export unavailable. Reopen the local player and try again.');
            }
        }finally{saveLong.disabled=false;}
    };
    dialog.addEventListener('close',()=>{request++;filePanel?.dismiss(true);});
    window.addEventListener('pagehide',()=>{request++;filePanel?.dismiss(true);});
    for (const box of [options,output]) {
        for(const type of ['input','change'])box.addEventListener(type,event=>event.stopPropagation());
    }
    const deliverySource=()=> (!desktop || standard() || deliveryEditor?.folderB()) && local() && !isTransportPreview(localFiles[from.value]) &&
        (/\.(mp4|mov)$/i.test(localFiles[from.value].name) || (!desktop && selectedTS()));
    const initDelivery=()=>mountBroadcastEncoder({node,button,field,select,number,container:deliveryBox,output,getSource:deliverySource,getRoute:()=>({input:from.value,output:to.value}),done,checkPlan,refresh,guideTarget:guide,fileMode,appleAvailable,
        transportInput(){
            const file=localFiles[from.value];
            return packetOnly[from.value] || isTransportPreview(file) || /\.(?:ts|m2ts|mts|trp)$/i.test(file?.name) ||
                /^video\/mp2t(?:;|$)/i.test(file?.type);
        },
        showPlan(summary){
            planLabel=summary;
            advanced.open=false;
            meter.reset();
            refresh();
        },
        run:async (settings,target,file,spec,unchangedPlan,reviewAV1=false,directTS=false)=>{
            const input=from.value, dest=to.value, browser=!desktop && !file;
            const folderB=target==='folder-b', mpeg2=target==='mpeg2-b';
            const hlsFromB=!directTS && !file && !reviewAV1 && target==='b' && deliveryEditor.originalHLSB(settings) &&
                !deliveryToBReason(settings) && unchangedPlan();
            const savedFromB=input==='b' && dest==='b' && !file && !directTS &&
                (mpeg2?settings.codec==='mpeg2':target==='saved-b' && settings.container==='mp4') &&
                deliveryEditor.originalFileB(settings,reviewAV1) && unchangedPlan();
            const reviewFromB=hlsFromB || (directTS && input==='b' && deliveryEditor.originalTransportB());
            if (directTS && (!desktop || (!standard() && !reviewFromB) || dest!=='b' || target!=='b' || file || reviewAV1 ||
                settings.container!=='ts' || !['h264','hevc'].includes(settings.codec) || !unchangedPlan()))
                throw Error('Check the MPEG-TS settings and decks.');
            if (task || job || !dialog.open || !sides.includes(input) || !sides.includes(dest) ||
                (folderB ? !desktop || !deliveryEditor.folderB() || file || spec || reviewAV1 || typeof unchangedPlan!=='function' :
                browser ? !spec || target!==dest || typeof unchangedPlan!=='function' : (!standard() && !reviewFromB && !savedFromB) || !!spec || (file && target!=='b')))
                throw Error('Check the source, destination and format before encoding.');
            if (!local() || (!file && !deliverySource()))
                throw Error('Select a local MP4 or MOV on '+input.toUpperCase()+'.');
            const reviewSelection=(reviewFromB || savedFromB) && selected.b;
            const label=dest.toUpperCase(), master=localFiles[input], ids={...deckId}, originals={...files};
            const originalA=localFiles.a;
            if (spec?.fit720) {
                if (inspected?.file!==master || probe?.state!=='ready' || !probe.fit)
                    throw Error('Check the fitted picture size before encoding.');
                spec={...spec,...probe.fit};
            }
            const privateHLS=spec?.privateHevcHLS===true;
            const privateOutput=privateHLS || spec?.privateHevcTS===true;
            const privateB=privateOutput && input==='b';
            const moviePlan=privateOutput && tapeSet.planTS(input,master);
            const hlsPlan=spec?.hlsOutput?tapeSet.planTS(input,master):null;
            if (spec?.hlsOutput && (!browser || !spec.transportOutput || !hlsPlan || !browserHlsRoute(input,dest)))
                throw Error('Use a local movie on A or B and keep previous B takes on the tape. Check tape capacity.');
            // The local browser copy has its own program/PID choice. A terminal
            // track number, imported movie or speaker choice cannot supply it.
            const source=browser && selectedTS() && recordings[input];
            const program=source && source.selection, tracks=source && source.encodeAudio;
            if (source && !program) throw Error('Choose a program on '+input.toUpperCase()+' first.');
            const soundPlan=program && chooseProgramAudio(true,spec);
            if (soundPlan?.blocked) throw Error(tsNotice.textContent);
            const audioPID=tsAudio.value, transport=program && {...program,audioChoice:soundPlan.choice};
            const unchanged=()=> (!(reviewFromB || savedFromB) || selected.b===reviewSelection) && (!privateOutput || (moviePlan?.valid() && localFiles.a===originalA)) &&
                (!hlsPlan || hlsPlan.valid()) && from.value===input && to.value===dest && localFiles[input]===master && !fromURL[input] &&
                sides.every(side=>deckId[side]===ids[side] && files[side]===originals[side]) &&
                (!source || (recordings[input]===source && source.selection===program &&
                    source.encodeAudio===tracks && tsAudio.value===audioPID)) && (!(browser || reviewAV1 || folderB || mpeg2 || directTS || hlsFromB || savedFromB) || unchangedPlan());
            const checkRoom=()=>{
                if (browser && input===dest && !tapeSet.forSide(input))
                    throw Error('This source cannot stay in the tape picker. Choose the other deck for the copy.');
                if (!tapeSet.room(input,1,dest)) throw Error('Tape full. Save the set or remove an unused entry in TapeDeck.');
            };
            const setCues=()=>{
                if (reviewFromB) {
                    $('start-b').value='0';
                    return setAnalysisLength(Number(settings.trimLength)>0?String(settings.trimLength):'');
                }
                if (!browser) return setDeliveryCues(settings);
                $('start-'+input).value=$('start-'+dest).value='0';
                setAnalysisLength();
            };
            if (reviewFromB) checkRoom();
            if (browser) {
                checkRoom();
                if (input===dest && !confirm(privateB?
                    'Encode the selected B movie to HEVC '+(privateHLS?'HLS fMP4':'TS')+' and a new MP4 review on B? Previous takes stay on the tape.':hlsPlan?
                    'Encode the selected B movie to a new HLS take on B? The original stays in the tape picker.':
                    'Replace the original on deck '+label+' with its encoded copy? '+
                    'The input stays in the tape picker. Save unsaved recordings first. Files on disk stay unchanged.'))
                    throw Error('Encoding cancelled. '+label+' is unchanged.');
            }
            const recallTS=directTS && reviewFromB && deliveryEditor.transportRecall();
            const priorTS=recallTS && av1PriorFiles();
            if (priorTS && !distinctTransportTakes(priorTS))
                throw Error('The B takes have ambiguous file details. Choose distinct movies.');
            const appendReview=(reviewAV1 || hlsFromB || recallTS) && target==='b';
            const keepReview=appendReview && deckOccupied('b');
            if (appendReview) {
                checkRoom();
                const hold=av1HistoryHold();
                if (hold) throw Error(hold);
            }
            if (privateOutput && (!browser || !browserHlsRoute(input,dest) || source || spec.transportOutput ||
                !moviePlan?.valid() || (privateHLS && spec.privateHevcTS) ||
                (privateB && (playbackProxy('b') || recordings.b)) ||
                spec.container!=='mp4' || spec.codec!=='hevc'))
                throw Error('HEVC packaging needs a local movie, a working tape with room for prior takes and MP4 review on B.');
            const control=job=new AbortController();
            if (!desktop) lastDelivery=control;
            const current=()=>!control.signal.aborted && job===control && !task && dialog.open && unchanged();
            const guard=()=>{if (!current())throw Error('The decks or settings changed. Your new selection was kept.');};
            let submittedSchedule,transportTrack,reviewPlayer,pendingNative=false,ready=false,receipt='',stoppedTS=false;
            if (!file) pauseLocalWriterForMedia('Encoding');
            busy(true);
            if (!file) meter.begin();
            else meter.reset('Checking the finished file…');
            stop.disabled=false;
            actions.scrollIntoView({block:'nearest'});
            try {
                const grant=desktop && selected[input];
                if (desktop && (!await grant || grant!==selected[input]))
                    throw Error(savedFromB?'Select the original B movie again.':'Choose a local MP4 or MOV on this Mac.');
                guard();
                if (target==='saved-b' || mpeg2) {
                    const requestId=++nextId;
                    const eligible=settings.container==='mp4' && settings.codec==='h264' &&
                        settings.pixel==='yuv420p' && ['progressive','deinterlace'].includes(settings.scan) &&
                        ['aac','none'].includes(settings.audio) && (!settings.captions || settings.captions==='omit');
                    meter.show('encoding',reviewAV1?'Encoding and checking AV1 before saving…':'Saving a file for B');
                    stop.textContent='Cancel encoding';
                    if(eligible) {
                        savePartial.disabled=true;
                        savePartial.hidden=false;
                    }
                    let timer,waiting=eligible;
                    const offer=async()=>{
                        if(!waiting || !current())return;
                        let available;
                        try {available=await desktop.postMessage({op:'canStopDelivery',requestId});}
                        catch {
                            if(waiting && current())savePartial.hidden=true;
                            return;
                        }
                        if(!waiting || !current())return;
                        if(available!==true) {timer=setTimeout(offer,500);return;}
                        savePartial.onclick=async()=>{
                            if(!waiting || !current() || savePartial.disabled)return;
                            savePartial.disabled=true;
                            const accepted=await desktop.postMessage({op:'stopAndSaveDelivery',requestId}).catch(()=>false);
                            if(!waiting || !current())return;
                            meter.show(accepted?'checking':'encoding',accepted?
                                'Finishing and checking the partial MP4. Cancel discards it before saving.':
                                'Stop and save unavailable. Waiting for the delivery result.');
                        };
                        savePartial.disabled=false;
                        meter.show('encoding','Stop and save keeps buffered frames, sometimes the whole clip. Cancel discards unfinished work.');
                    };
                    let reply;
                    try {
                        if(eligible)timer=setTimeout(offer,350);
                        reply=await desktop.postMessage({op:mpeg2?'encodeMPEG2ReviewFileB':reviewAV1?'encodeAV1ReviewFileB':'encodeDeliveryFileB',settings,requestId,
                            ...(savedFromB?{source:{name:master.name,size:master.size,modified:master.lastModified}}:{}),
                            ...(savedFromB && nativePrograms.b?{stoppedProgram:stoppedProgramB()}:{})});
                    } finally {
                        waiting=false;
                        clearTimeout(timer);
                        savePartial.hidden=true;
                        savePartial.onclick=null;
                        stop.textContent='Stop encoding';
                    }
                    if(!reply) throw Error('Save cancelled. B is unchanged.');
                    receipt=(reply.file==='partial.mp4'?'Saved partial recording · ':'Saved ')+reply.file+' in '+reply.folder+'. ';
                    pendingNative=!!(mpeg2 && reply.savedB);
                    guard();
                    const info=reply.savedB;
                    if (mpeg2 && !info) throw Error('MPEG-2 review unavailable. B is unchanged.');
                    if(!unchangedPlan() || !info || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(info.token) ||
                       info.name!==reply.file || !Number.isSafeInteger(info.size) || info.size<=0 || !Number.isSafeInteger(info.modified))
                        throw Error('File statistics unavailable. B is unchanged.');
                    if (reviewAV1 && !savedAV1Review(reply,settings))
                        throw Error('Could not verify the AV1 review file. B is unchanged.');
                    if (mpeg2) {
                        if (reply.recallSavedB!==true || reply.files!==1 || !savedMPEG2Review(info,settings))
                            throw Error('Could not verify the MPEG-2 review. B is unchanged.');
                        meter.show('checking',receipt+'Open the review to check playback before replacing B.');
                        const file=await pickMPEG2Review(actions,info,control.signal);
                        guard();
                        reviewPlayer=await prepareMPEG2Review(file,info,control.signal);
                        guard();
                    }
                    stop.disabled=true;
                    const accepted=await desktop.postMessage({op:'selectSavedB',token:info.token});
                    if (accepted===true) pendingNative=false;
                    guard();
                    if(accepted!==true)throw Error('Could not open the saved file. B is unchanged.');
                    if (savedFromB) rememberOriginalTake(master,info.token);
                    if (savedFromB || reply.recallSavedB===true) rememberSavedTake(info,reply.folder,reviewAV1);
                    else clearSavedTakes();
                    mountSavedB(info,reply.folder,settings,reviewAV1,false,reviewPlayer,savedFromB);
                    reviewPlayer=null;
                    savedForScore=scoreOnlyB===info ? info : null;
                    changedDeck=false;
                    return receipt+'File statistics loaded on B. Close to inspect the saved file.';
                }
                if (desktop && target!=='b') {
                    meter.show('encoding','Saving to a new folder');
                    if (folderB) {
                        const stamp=f=>({name:f.name,size:f.size,modified:f.lastModified});
                        const request={op:'encodeDeliveryFromB',settings,source:stamp(master)};
                        if (playbackProxy('b')) {
                            const original=originalForFolderB();
                            const picked=pickedOriginalB();
                            if (!unchanged() || (!original && !picked)) throw Error('Select the original AV1 take on B again.');
                            if (picked) request.pickedAV1=picked;
                            else request.original=stamp(original);
                        }
                        const grant=selected.b;
                        if (staleAV1Picks.has(grant)) throw Error(pickAgain);
                        const result=await desktop.postMessage(request);
                        if (request.pickedAV1 && result?.stalePickedAV1===true) {
                            staleAV1Picks.add(grant);
                            throw Error(pickAgain);
                        }
                        return result;
                    }
                    return await desktop.postMessage({op:'encodeDelivery',settings});
                }
                let movie=file, original, note='', browserTrack, transportAudio, hevcDelivery, tsSize, tsTicket;
                if (desktop) {
                    const reason=deliveryToBReason(settings);
                    if (reason) throw Error(reason);
                    const kind=settings.container, review=['hls','ts'].includes(kind);
                    meter.show('encoding',directTS?'Preparing '+(settings.codec==='hevc'?'HEVC':'H.264')+' MPEG-TS and MP4 review':review?'Saving '+kind.toUpperCase()+' and preparing an MP4 review copy':'FFmpeg on this Mac');
                    const request={op:directTS?'encodeTransportToB':reviewAV1?'encodeAV1ReviewToB':'encodeDeliveryToB',settings};
                    if (reviewFromB) request.source={name:master.name,size:master.size,modified:master.lastModified};
                    const f=await desktop.postMessage(request);
                    pendingNative=true;
                    if (review) {
                        // The package remains saved even if playback, selection or the deck guard fails.
                        if (directTS) tsSize=transportReviewSize(f,settings.codec);
                        else receipt=reviewDeliveryReceipt(f,kind,settings.codec);
                        if (f.reviewUnavailable===true && Object.keys(f).length===2) {
                            pendingNative=false;
                            guard();
                            throw Error('MP4 review unavailable. B needs a playable copy up to 48 MiB. B is unchanged.');
                        }
                        const prefix='VideoBench-'+kind.toUpperCase()+'-Review-';
                        if (f.reviewUnavailable!==undefined || f.original!==undefined || f.mime!=='video/mp4' ||
                            typeof f.name!=='string' || !f.name.startsWith(prefix) ||
                            !/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}\.mp4$/.test(f.name.slice(prefix.length)))
                            throw Error('Invalid '+kind.toUpperCase()+' review MP4. B is unchanged.');
                    } else if (f?.hls!==undefined || f?.ts!==undefined || f?.reviewUnavailable!==undefined ||
                        (typeof f?.name==='string' && /^VideoBench-(HLS|TS)-Review-/.test(f.name))) {
                        const ts=f?.ts!==undefined || f?.name?.startsWith?.('VideoBench-TS-Review-');
                        throw Error('Unexpected '+(ts?'TS':'HLS')+' review. B is unchanged.');
                    }
                    guard();
                    ({movie,original}=nativeDeliveryMovies(f,settings));
                    if (reviewAV1) {
                        meter.show('loading','Checking AV1 headers, frame times and audio…');
                        try { await verifyMacAV1(original || movie,settings,control.signal); }
                        catch (e) {
                            guard();
                            throw Error('AV1 review failed. '+(e.message || 'Check the MP4 settings.')+' B is unchanged.');
                        }
                        guard();
                    }
                    if (original) note='Playing an H.264 copy. Save, TapeDeck and VMAF use the AV1 original ('+
                        (original.size/1048576).toFixed(2)+' MiB).';
                } else if (!file) {
                    const {encodeBrowser}=await import('./quick-encode.js?v=studio1815');
                    guard();
                    let track,sound;
                    movie=await encodeBrowser(master,{width:spec.width,height:spec.height,kbps:spec.bitrate_kbps,
                        sourceSize:spec.sourceSize,fps:spec.fps,bitrateMode:spec.bitrateMode,gop:spec.gop,container:spec.container,profile:spec.profile,codec:spec.codec,
                        deviceTake:deviceTakes.has(master),copyAudio:spec.copyAudio,
                        transport,
                        transportOutput:spec.transportOutput===true,
                        onTransportAudio:(spec.transportOutput || privateOutput)?a=>{transportAudio=a;}:undefined,
                        onPlayback:(encoded,copy,readback)=>{guard();av1Playback.set(encoded,{file:copy,track:readback});},
                        onSchedule:(r,t)=>{submittedSchedule=r;transportTrack=t;},displayFallback:true,onVerified:t=>{track=t;},onAudio:a=>{sound=a;}},control.signal,
                        (n,total)=>meter.show('encoding','Frame '+n+' of '+total,n/total),
                        (stage,details)=>meter.show(stage,details));
                    guard();
                    if (track?.container!==spec.container || track.requestedFps!==spec.fps ||
                            track.requestedBitrateMode!==spec.bitrateMode || (spec.bitrateMode && track.targetKbps!==spec.bitrate_kbps) ||
                            !track.codec?.startsWith(spec.codec==='av1'?'av01.':spec.codec==='hevc'?'hvc1.':'avc1.') ||
                            (spec.profile!=='auto' && track.profile!==spec.profile))
                        throw Error('Unable to verify the requested movie format. '+label+' is unchanged.');
                    if (spec.copyAudio && !['copied','absent'].includes(sound?.status))
                        throw Error('Could not keep the original AAC. Choose No audio or use FFmpeg. '+label+' is unchanged.');
                    track.copiedAudio=sound?.status==='copied';
                    note=sound?.message || '';
                    if(av1Playback.has(movie)) note=av1PlaybackNote;
                    browserTrack=track;
                }
                guard();
                if (spec?.transportOutput) {
                    if (spec.copyAudio && !browserTrack.copiedAudio)
                        throw Error('No compatible AAC track. Choose No audio to make a silent TS. '+label+' is unchanged.');
                    meter.show('packaging','Program 101 · Checking packets. '+label+' stays in place until verification.');
                    if (hlsPlan && (browserTrack.frames>3600 || browserTrack.videoSeconds>120))
                        throw Error('Local HLS supports up to 120 seconds and 3,600 frames. B is unchanged.');
                    const {file:ts,install,archive}=await prepareBrowserTS(movie,browserTrack,control.signal,transportAudio,dest,!!hlsPlan);
                    guard();
                    if (hlsPlan && (archive?.file!==ts || !(archive.zip instanceof File)))
                        throw Error('The HLS package could not be verified. B is unchanged.');
                    meter.show('loading','Checking the first three TS pictures…');
                    try {
                        await tsPreview(ts,{signal:control.signal,verifyStart:browserTrack});
                    } catch {
                        guard();
                        throw Error('The player could not verify the first three TS pictures. '+label+' is unchanged. Try H.264 MP4.');
                    }
                    guard();
                    let tsOrder;
                    if (transportTrack && submittedSchedule?.output===movie && input==='a' && dest==='b') {
                        const {file,times,provenance,rectangle}=submittedSchedule;
                        const clock=await copiedVideoClock(ts,movie,transportTrack,control.signal);
                        guard();
                        if (clock) tsOrder=Object.freeze({file,output:ts,times:Object.freeze([times[0],clock]),provenance,rectangle});
                    }
                    checkRoom();
                    // No deck or tape writes before both the worker and the actual
                    // receiver have checked this one immutable File.
                    stop.disabled=true;
                    if (archive) {
                        hlsPlan.adopt(ts);
                        retainSegments(ts,archive.zip);
                    } else tapeSet.commit(input,[ts],dest,{program:101,pid:256});
                    rememberRecording(ts,ids[input],dest);
                    setCues();
                    scanRecording(dest,ts,{manual:true,install});
                    bindSchedule(tsOrder,input,dest,ids[input]);
                    if (input===dest) quickSource=null;
                    changedDeck=true;
                    const save=button(archive?'Download ZIP':'Save TS'), installed=recordings[dest];
                    save.onclick=()=>{
                        if (!archive) saveCopy(ts);
                        else if (dialog.open && !done.hidden && done.contains(save) && lastDelivery===control &&
                            !control.signal.aborted && !job && recordings[dest]===installed &&
                            installed?.file===ts) saveCopy(archive.zip);
                    };
                    const summary='Program 101 · H.264 PID 256'+(browserTrack.copiedAudio?
                        ' · AAC PID 257 · '+(transportAudio.language || 'Language unspecified')+
                        ' · '+copiedAACFormat(transportAudio):' · Video only');
                    done.replaceChildren(handoff,back,compare,quality,save,node('p','record-handoff',summary));
                    if (browserTrack.requestedBitrateMode) done.append(node('p','record-handoff',
                        'Constant video rate requested · '+browserTrack.targetKbps+' kb/s. Before packaging, '+
                        measuredRate(browserTrack.videoBps,browserTrack.targetKbps)+'. Transport rate is separate.'));
                    if (browserTrack.copiedAudio) {
                        const note=node('p','record-handoff','MPEG-TS omits the movie’s audio trims. '+
                            'The saved file may include extra audio at the start or end. Keep the original for exact cuts.');
                        note.id='ts-audio-trims';
                        save.setAttribute('aria-describedby',note.id);
                        done.insertBefore(note,save);
                    }
                    // A web preview can save a Blob directly. The app also needs a
                    // local ZIP destination in its native download handler.
                    const archiveMode=document.querySelector('meta[name="videobench-local-hls"]')?.content;
                    if (archive) done.append(node('p','record-handoff',
                        'HLS · '+archive.count+(archive.count===1?' TS segment':' TS segments')+
                        ' · B plays the ordered segments. Download ZIP before leaving this session.'));
                    else if (archiveMode===(appleAvailable?'apple-trial':'trial')) {
                        const pack=button('Save HLS ZIP');
                        pack.id='ts-hls-zip';
                        const help=node('p','record-handoff','Local HLS preview · One rendition from '+label+'. Each keyframe starts a segment. Short clips may have just one. No upload.');
                        help.id='ts-hls-status';
                        help.setAttribute('role','status');
                        pack.setAttribute('aria-describedby',browserTrack.copiedAudio?'ts-audio-trims '+help.id:help.id);
                        const attached=()=>pack.isConnected && recordings[dest]?.file===ts;
                        // Check copied AAC against the generated TS, not the movie's
                        // edit list. Keep Save TS available while checking the ZIP.
                        async function checkAudio() {
                            const ready=help.textContent;
                            pack.disabled=true;
                            help.textContent='Checking HLS segment boundaries…';
                            try {
                                const {inspectLocalHls}=await import('./hls-local.js');
                                if(!attached())return;
                                const data=new Uint8Array(await ts.arrayBuffer());
                                if(!attached())return;
                                inspectLocalHls(data,browserTrack);
                                help.textContent=ready;
                                pack.disabled=false;
                            } catch(error) {
                                if(attached()) help.textContent=error.constructor===Error?error.message:'Could not check HLS. Use Save TS instead.';
                            }
                        }
                        pack.onclick=async()=>{
                            const current=()=>dialog.open && !job && !done.hidden && attached();
                            if(pack.disabled || !current())return;
                            pack.disabled=true;
                            help.textContent='Checking segment boundaries…';
                            try {
                                const {localHls}=await import('./hls-local.js');
                                if(!current())return;
                                const data=new Uint8Array(await ts.arrayBuffer());
                                if(!current())return;
                                const {file,count}=localHls(data,browserTrack);
                                if(!current())return;
                                saveCopy(new File([file],ts.name.replace(/[.]ts$/i,'-HLS.zip'),{type:'application/zip'}));
                                help.textContent=(count===1?'1 TS segment':count+' TS segments')+
                                    ' · Unzip and keep index.m3u8 with the media. '+label+' keeps the full TS.';
                            } catch(error) {
                                if(current()) help.textContent=error.constructor===Error?error.message:'Could not prepare HLS. Save the TS instead.';
                            } finally {pack.disabled=false;}
                        };
                        done.append(pack,help);
                        if(browserTrack.copiedAudio) void checkAudio();
                    }
                    showRecordingWindow(browserTrack.trim);
                    done.hidden=false;
                    ready=true;
                    meter.finish((archive?'HLS':'MPEG-TS')+' in '+label+' · '+(ts.size/1048576).toFixed(2)+' MiB');
                    sync();
                    return archive?'HLS ready in B. Download ZIP to keep index.m3u8 and its segments.':label+' is ready. Inspect the original packets in MPEG-TS.';
                }
                if (privateOutput && spec.copyAudio && !browserTrack.copiedAudio)
                    throw Error('No compatible AAC. Choose No audio for silent output. B is unchanged.');
                // The single-buffer picture retry can return a new File. Bind the
                // package and its save guard to the exact MP4 that passed playback.
                if (!file) meter.show('loading','Checking the first picture…');
                movie=await openCopy(movie,control.signal,browserTrack,
                    message=>meter.show('loading',message),current);
                guard();
                if (privateOutput) {
                    meter.show('packaging',privateHLS?'Packaging HEVC HLS fMP4…':'Checking HEVC TS against the MP4 review…');
                    const prepare=privateHLS?(await import('./engine/private-hevc-hls.mjs')).preparePrivateHevcHls:
                        (await import('./engine/private-hevc-b.mjs')).preparePrivateHevcB;
                    guard();
                    try {
                        hevcDelivery=await prepare({enabled:privateOutput,movie,track:browserTrack,
                            audio:transportAudio,signal:control.signal});
                    } catch (error) {
                        guard();
                        if (!privateHLS) throw error;
                        throw Error('HEVC HLS packaging failed. B is unchanged. '+error.message);
                    }
                    guard();
                    if (hevcDelivery.reviewB!==movie) throw Error('HEVC review changed. B is unchanged.');
                }
                const inputTracks=source?[]:await trackBitrates(master,control.signal,'export');
                guard();
                const outputTracks=browserTrack?null:await trackBitrates(original || movie,control.signal,'export');
                guard();
                const nativeHEVC=directTS && settings.codec==='hevc';
                if (nativeHEVC) {
                    const video=outputTracks.filter(t=>t.kind==='video');
                    if (video.length!==1 || video[0].codec!=='hvc1')
                        throw Error('Expected an HEVC MP4 review. B is unchanged.');
                }
                const rows=browserTrack?browserReadback(browserTrack,spec,spec.copyAudio,inputTracks):
                    deliveryReadback(settings,inputTracks,outputTracks,!!file);
                const checkRow=outputCheck(rows,hevcDelivery || nativeHEVC?'B · HEVC MP4 review':(receipt || directTS)?'B · MP4 review copy':file?'B · Imported movie':
                    browserTrack?label+' · Browser':original?'B · AV1 original':'B · FFmpeg');
                guard();
                if (pendingNative) {
                    // The final selection is a short commit. An expired temporary
                    // grant leaves both the native and visible B decks intact.
                    stop.disabled=true;
                    if (priorTS) {
                        const now=av1PriorFiles();
                        if (now.length!==priorTS.length || now.some((f,i)=>f!==priorTS[i]) ||
                            !distinctTransportTakes([...now,movie]))
                            throw Error('The B takes changed or are ambiguous. B is unchanged.');
                    }
                    const before=keepReview?av1PriorFiles().map(f=>({name:f.name,size:f.size,modified:f.lastModified})):null;
                    const ok=await desktop.postMessage({op:'select',side:'b',source:'delivery',
                        name:movie.name,size:movie.size,modified:movie.lastModified,...(before?{before}:{})});
                    if (directTS) {
                        tsTicket=transportReviewTicket(ok,tsSize);
                        if (recallTS && issuedTransportTicket(tsTicket))
                            throw Error('The original MPEG-TS ticket has expired.');
                    }
                    else if (ok!==true) throw Error('Could not select the new copy. B is unchanged.');
                    pendingNative=false;
                    guard();
                    acceptedDeliveries.add(movie);
                    if (original) {
                        const av1=outputTracks.find(t=>t.kind==='video' && t.codec==='av01');
                        av1Deliveries.set(movie,{size:original.size,videoBps:av1?.bps,
                            original:av1 && original,checkedReview:reviewAV1});
                    }
                }
                checkRoom();
                if (hevcDelivery) retainReview(movie,hevcDelivery,privateHLS);
                if (!file) rememberRecording(movie,ids[input],dest);
                tapeSet.commit(input,[movie],dest);
                if (keepReview) appendMacReview(movie,recallTS?'TS · MP4 review':hlsFromB?'HLS · MP4 review':'AV1 · MP4');
                else selectDeckFiles(dest,[movie]);
                if (input===dest) quickSource=null;
                changedDeck=true;
                if (desktop) lastDelivery=control;
                setCues();
                bindSchedule(submittedSchedule,input,dest,ids[input]);
                done.replaceChildren(handoff,back,compare,quality);
                showRecordingWindow(browserTrack?.trim);
                sync();
                if (directTS) {
                    if (recallTS) {
                        originalSizes.set(movie,tsSize);
                        transportReviews.set(movie,{hevc:nativeHEVC,issued:new Set([tsTicket])});
                    }
                    bindOriginalTransportB(movie,tsTicket,control,nativeHEVC);
                } else if (hevcDelivery) {
                    const selectedB=deckId.b, review=tapeSet.find({file:movie});
                    const parent=tapeSet.find({file:master});
                    const save=button(privateHLS?'Save HLS ZIP':'Save TS');
                    if (privateHLS) save.id='private-hevc-hls-save';
                    save.onclick=()=>{
                        if (!dialog.open || done.hidden || !done.contains(save) || lastDelivery!==control ||
                            control.signal.aborted || job || deckId.b!==selectedB ||
                            localFiles.b!==hevcDelivery.reviewB || deckId.a!==ids.a || localFiles.a!==originalA ||
                            files.a!==originals.a || !parent || !review || tapeSet.find({file:master})!==parent ||
                            tapeSet.find(tapeSet.forSide('b'))!==review ||
                            (!privateB && tapeSet.find(tapeSet.forSide('a'))!==parent)) return;
                        if (privateHLS) hevcDelivery.saveHLS(localFiles.b,saveCopy);
                        else hevcDelivery.saveTS(localFiles.b,saveCopy);
                    };
                    done.append(save,node('p','record-handoff',privateHLS?
                        'HEVC HLS fMP4 · ZIP contains a VOD playlist, init.mp4 and '+hevcDelivery.segments.length+
                        (hevcDelivery.segments.length===1?' media fragment.':' media fragments.')+
                        ' B plays the encoded MP4. Save the ZIP before leaving. Extract all files together.'+
                        (browserTrack.copiedAudio?' AAC trims use MP4 edits. Players that ignore edits may play extra audio.':' Video only.'):
                        'HEVC TS original · B plays the MP4 review.'+
                        (browserTrack.copiedAudio?' TS omits MP4 audio trims and may include extra audio at either end.':'')));
                } else if (!file) {
                    const save=button(receipt?'Save review MP4':settings.codec==='av1'?'Save AV1 MP4':'Save '+(movie.type==='video/quicktime'?'MOV':'MP4'));
                    save.onclick=()=>saveCopy(original || movie);
                    done.append(save);
                }
                done.append(checkRow);
                done.hidden=false;
                ready=true;
                if (hevcDelivery) {
                    if (privateHLS) {
                        meter.finish('HEVC HLS fMP4 packaged · MP4 review in B');
                        return 'Ready in B · MP4 review. Choose Save HLS ZIP to keep the fMP4 package.';
                    }
                    meter.finish('HEVC TS verified · MP4 review in B');
                    return 'Ready in B · MP4 review. Choose Save TS to keep the HEVC transport original.';
                }
                if (!file) meter.finish('Ready in '+label+' · '+(original?'AV1 original · ':'')+((original || movie).size/1048576).toFixed(2)+' MiB');
                if (directTS) return (nativeHEVC?'HEVC ':'')+'MP4 review in B. Choose Save original TS to keep the MPEG-TS file.';
                if (receipt) return receipt+'Ready in B · MP4 review copy from '+(settings.container==='ts'?'output.ts.':'the saved segments.');
                return 'Ready in '+label+' · '+movie.name+' · '+(movie.size/1048576).toFixed(2)+' MiB. '+(file?'Check the trim and cue before comparing.':note);
            } catch (error) {
                reviewPlayer?.dispose();
                if (pendingNative) desktop.postMessage({op:'cancelEncode'}).catch(()=>{});
                if (receipt) throw Error(receipt+(control.signal.aborted?'Review cancelled. B is unchanged.':
                    error?.message || 'Could not load the MP4 review copy. B is unchanged.'));
                if (spec?.transportOutput) {
                    stoppedTS=true;
                    if (error?.transportOverflow && !control.signal.aborted) {
                        const {seconds,bytes,partial}=error.transportOverflow;
                        error=Error(transportSizeAdvice(seconds,spec.bitrate_kbps,spec.copyAudio,bytes,partial));
                    }
                    if (control.signal.aborted) meter.reset('MPEG-TS encoding cancelled. '+label+' is unchanged. Retry when ready.');
                    else meter.fail((error?.message || 'MPEG-TS could not be verified.')+' Review the settings and retry.');
                }
                if (control.signal.aborted) throw Error('Encoding cancelled.');
                throw error;
            } finally {
                if (job===control) job=null;
                if (!stoppedTS && (!ready || file)) meter.reset();
                busy(false);
                if (stoppedTS) meter.pin(deliveryEditor.dock);
                if (ready) reviewRecording(hlsFromB && settings.codec==='h264' ? receipt+'H.264 TS. ' : receipt,hlsFromB);
            }
        }});

    // Disclosure state is independent of the selected output. Collapsing the
    // controls, searching or looking around never silently switches encoders.
    // Seed fields before the disclosure paints. A queued toggle event could
    // overwrite the first edit when a preset is picked immediately.
    // An ENC key starts with the same editable browser job on either deck.
    // Changing a destination cannot silently reset its rate or sound.
    function openDelivery() {
        if (job || proposal || plan.checked || engine.value!=='browser' ||
            (desktop && !standard() && !deliveryEditor.folderB()) || workerRecipe()) return;
        options.open=true;
        if (planLabel) { refresh();return; }
        const v=variants[current.selectedIndex];
        const base={
            size:v.width.value || v.height.value?'custom':'source',
            width:v.width.value, height:v.height.value, fps:web()?'source':v.fps.value || 'source',
            mode:web() || v.mode.value==='bitrate_kbps'?'vbr':'crf',
            bitrate:v.bitrate_kbps.value, crf:v.crf.value,
            audio:(web()?copyAudio.checked:v.audio_kbps.value)?'aac':'none'
        };
        if (!web()) Object.assign(base,{
            codec:v.codec.value==='libx265'?'hevc':'h264',pixel:v.pixel_format.value,
            audioRate:v.audio_kbps.value || '192',speed:v.preset.value,
            gop:v.max_gop.value || '60', bframes:v.max_b_frames.value || '2',
            trimStart:start.value || '0', trimLength:seconds.value || '0'
        });
        deliveryEditor.open(base);
        refresh();
    }
    disclosure.onclick=event=>{
        event.preventDefault();
        if (job || proposal) return;
        if (!options.open) return openDelivery();
        if (desktop) { options.open=false; refresh(); }
    };
    function simpleSettings() {
        options.open=false;
        planLabel='';
        done.hidden=true;
    }
    useSimple.onclick=()=>{
        deliveryEditor.reset();
        simpleSettings();
        advanced.open=true;
        refresh();
    };
    engine.onchange=()=>{
        clearInput();
        simpleSettings();
        meter.reset();
        if (engine.value==='browser') openDelivery();
        else { advanced.open=true; refresh(); }
    };
    // Keep the ordinary encoder settings intact. A two-rate trial has a
    // separate review screen and needs a second, explicit action to encode.
    const trialExport=button('Export Mac / CLI settings');
    trialExport.id='trial-export';
    trialExport.hidden=true;
    hint.after(trialExport);
    let job=null, lastDelivery, nextId=0, proposal=null, replay=null;
    const workerCodec=codec=>!!codec && !['libx264','libx265'].includes(codec);
    const workerRecipe=()=>!web() && variants.some(v=>workerCodec(v.codec.value));
    function runnable() {
        if (proposal.variants.some(v=>workerCodec(v.codec))) return false;
        if (desktop) return true;
        if ((proposal.start_seconds??0)!==0||proposal.seconds!=='end') return false;
        if (!replay) return true;
        // WebCodecs can reuse the size and target, but not arbitrary FFmpeg settings.
        const [v]=proposal.variants;
        return v.bitrate_kbps>0 && v.bitrate_kbps<=20000 && (v.codec??'libx264')==='libx264' &&
            (v.pixel_format??'yuv420p')==='yuv420p' && !v.fps && !v.audio_kbps &&
            v.max_gop===undefined && v.max_b_frames===undefined &&
            (v.width===undefined || (v.width%2===0 && v.height%2===0 &&
                v.width<=1920 && v.height<=1920 && v.width*v.height<=2073600));
    }
    reviewEncoder=(config,origin=null)=>{
        if (task || job || dialog.open || !localFiles.a || fromURL.a || isTransportPreview(localFiles.a)) return;
        from.value='a';
        to.value='b';
        player.stop();
        simpleSettings();
        proposal=config;
        replay=origin;
        done.hidden=true;
        meter.reset();
        dialog.showModal();
        refresh();
        dialog.scrollTop=0;
    };
    trialExport.onclick=()=>{if (!job && proposal) downloadSettings(proposal);};
    dialog.addEventListener('close',()=>{
        if (!dialog.open) {
            proposal=replay=null;
            done.replaceChildren(handoff,back,compare,quality);
        }
    });

    const web=()=>!desktop && !plan.checked;
    const appleTSRoute=(choice=engine.value)=>appleTSTrial && (standard() ||
        ([appleTSChoice,appleHlsChoice,appleHevcChoice,appleHevcHlsChoice].includes(choice) && appleMovieB()));
    function appleMovieB() {
        return from.value==='b' && to.value==='b' && appleFileDecoder() && !!tapeSet.planTS('b',localFiles.b);
    }
    const appleAV1Route=()=>catalystAV1Available() && (standard() || appleMovieB());
    function applePackageSave(save,file,sourceA,signal,write) {
        const chosen={...deckId};
        save.onclick=()=>{
            if (dialog.open && !job && !signal.aborted && !done.hidden && done.contains(save) &&
                sides.every(side=>deckId[side]===chosen[side]) && localFiles.a===sourceA &&
                (recordings.b?.file ?? localFiles.b)===file) write();
        };
    }
    const appleEncoderLocked=()=>appleTSTrial && !appleFileDecoder() && from.value==='a' && to.value==='a';
    function appleSettings() {
        if (!appleAvailable || !web() || proposal || planLabel || options.open || engine.value==='browser') return null;
        const [,codec,container]=engine.value.split('-');
        const hevcHls=appleNativeHevc && engine.value===appleHevcHlsChoice;
        const hls=hevcHls || (appleNativeHls && engine.value===appleHlsChoice);
        const transportOutput=hls || engine.value===appleTSChoice || (appleNativeHevc && engine.value===appleHevcChoice);
        return {codec,container:transportOutput?'mp4':container,transportOutput,hls,hevcHls,
            bitrateKbps:Number(variants[current.selectedIndex].bitrate_kbps.value),
            keepAudio:copyAudio.checked};
    }
    const appleLimits='One local H.264 or HEVC movie · progressive 8-bit BT.709 SDR · up to HD, 120 s, 3,600 frames and 256 MiB. '+
        'Square pixels · 0°, 90°, 180° or 270°. Continuous 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps and selected variable camera timings. '+
        '44.1 or 48 kHz mono or stereo AAC can end up to 250 ms before video. Timed metadata requires confirmation to omit. For multiple audio tracks, use a single-track copy or choose silent video. The copy may omit title, language and other tags. Keep your original. Each copy can use up to 64 MiB.';
    // Offer a local retry without transferring a byte or changing the codec
    // behind the user's back. Single-copy browser presets map exactly.
    function offerDeviceEncoder() {
        const file=localFiles[from.value], v=variants[current.selectedIndex];
        if (!appleAvailable || appleEncoderLocked() || !web() || proposal || appleSettings() || !local() || selectedTS() ||
            isTransportPreview(file) || !(/\.(mov|mp4)$/i.test(file.name) || ['video/mp4','video/quicktime'].includes(file.type)) ||
            file.size<16 || file.size>256*1024*1024 || second.value || v.width.value || v.height.value ||
            ![1500,4000,8000].includes(Number(v.bitrate_kbps.value))) return;
        recover.hidden=false;
        recover.textContent='Try the on-device H.264 encoder';
        recover.onclick=()=>{
            engine.value='apple-h264-mp4';
            meter.reset();
            refresh();
            engine.focus();
        };
    }
    const appleCodec=settings=>settings.codec==='av1'?'AV1 MP4':(settings.codec==='h264'?'H.264':'HEVC')+' '+
        (settings.hevcHls?'HLS fMP4':settings.hls?'HLS':settings.transportOutput?'TS':settings.container.toUpperCase());
    const local=()=>localFiles[from.value] && !fromURL[from.value];
    let quickSource=null, browserFailure=null;
    function resetQuick() {
        engine.value='browser';
        browserFailure=null;
        plan.checked=false;
        advanced.open=limits.open=false;
        start.value='0'; seconds.value=second.value='';
        copyAudio.checked=true;
        for (const variant of variants) variant.box.remove();
        variants.length=0;
        current.replaceChildren();
        append(22);
        setProfile(1);
        quickSource=localFiles[from.value];
    }
    restoreQuick.onclick=resetQuick;
    const selectedTS=()=>!!localFiles[from.value] && recordings[from.value]?.video===localFiles[from.value];
    // An explicit PID belongs to one program selection on one immutable source.
    // A deck change or program switch invalidates it even when PID numbers repeat.
    function chooseProgramAudio(active,delivery) {
        const rec=active && !desktop && selectedTS() && recordings[from.value];
        const tracks=rec?.encodeAudio;
        const available=tracks?.some(t=>t.codec==='AAC');
        const single=available && tracks.length===1;
        const source=rec?.selection;
        audioBox.hidden=!source;
        direct.setAttribute('aria-describedby',source?preflight.id+' '+tsNotice.id:preflight.id);
        const describe=programAudioLabel;
        if (audioSource!==source) {
            audioSource=source;
            tsAudio.replaceChildren();
            if (source && available && !single) {
                tsAudio.add(new Option('Choose one audio track…',''));
                for (const t of tracks) {
                    const option=new Option(describe(t),String(t.pid));
                    option.disabled=t.codec!=='AAC';
                    tsAudio.add(option);
                }
            }
        }
        if (!source) {
            tsNotice.textContent='';
            return {};
        }
        const keep=delivery ? delivery.copyAudio : !replay && copyAudio.checked;
        tsAudio.parentElement.hidden=!available || single;
        tsAudio.disabled=!!job || !keep || !available || single;
        const prefix=(delivery?'Browser copy only · ':'')+'Program '+source.program+' · ';
        if (!tracks) {
            tsNotice.textContent=prefix+'Audio map changed or unavailable. '+(keep?
                (delivery?'Choose a stable recording or select No audio under Audio & track selection.':
                    'Choose a stable recording or turn off “Keep original audio” for video only.'):
                'Video only. The source file stays intact.');
            return {blocked:keep};
        }
        if (!tracks.length) {
            // Quick copy allows video only. Advanced requires the requested AAC.
            const blocked=!!delivery && keep;
            tsNotice.textContent=prefix+'No audio tracks listed. '+(blocked?
                'Choose No audio under Audio & track selection to copy video only.':
                'This copy will be video only.');
            return {blocked};
        }
        const selected=keep && (single?tracks[0]:tracks.find(t=>t.codec==='AAC' && String(t.pid)===tsAudio.value));
        const omitted=tracks.filter(t=>t!==selected).map(describe).join(', ');
        if (keep && !selected) {
            tsNotice.textContent=prefix+(available?'Choose one AAC track to keep. Other tracks will be omitted. ':
                'This browser copy needs AAC. None of these tracks can be copied. ')+
                'Detected '+omitted+'. '+(delivery?'For video only, choose No audio under Audio & track selection.':
                    'For video only, open the size and audio settings and turn off “Keep original audio”.');
            return {blocked:true};
        }
        tsNotice.textContent=prefix+(selected?'Keep '+describe(selected):'Video only')+
            (omitted?'. Omit '+omitted:'')+'. The source file stays intact.'+
            (selected?.language && delivery?.container==='mov'?' This MOV copy omits the language tag.':'');
        return selected ? {choice:{pid:selected.pid,...(selected.language?{language:selected.language}:{})}} : {};
    }
    // Check only the open Encode panel. Cache metadata for the current
    // immutable File and discard late replies after a source or plan change.
    let inspected,probe;
    function clearProbe() {
        probe?.control.abort();
        clearTimeout(probe?.timer);
        probe=null;
    }
    function clearInput() {
        clearProbe();
        inspected?.control.abort();
        inspected=null;
    }
    dialog.addEventListener('close',()=>{
        if (dialog.open) return;
        clearInput();
        chooseProgramAudio(false);
        browserFailure=null;
    });
    async function readInput(file,transport,grant,signal) {
        if (desktop && !await grant) return false;
        const deviceTake=deviceTakes.has(file);
        // A filename or MIME type alone cannot identify the container.
        if (!transport && !deviceTake && file.size>=12) {
            const head=new DataView(await file.slice(0,12).arrayBuffer());
            signal.throwIfAborted();
            if (head.getUint32(0)===0x1a45dfa3)
                throw new RangeError('WebM or Matroska input. Convert it to an H.264 MP4 or MOV with FFmpeg to record a copy.');
            if (head.getUint32(0)===0x52494646 && head.getUint32(8)===0x41564920)
                throw new RangeError('AVI input. Convert it to an H.264 MP4 or MOV with FFmpeg to record a copy.');
        }
        if (desktop) return true;
        const module=await import('./quick-encode.js?v=studio1815');
        const input=await module.inspectRecordingInput(file,{transport,deviceTake},signal);
        return {input,module};
    }
    // Advanced delivery, saved recipes and confirmed in-place replacements
    // already have their own validation and do not use the simple copy contract.
    function simpleCopy(module,from,to,variant,copyAudio) {
        // The sweep editor adds a preset for command export only.
        const {preset='fast',...settings}=variant;
        if (preset!=='fast') throw new RangeError('Use the delivery editor to change the encoder preset.');
        return module.localRecordRecipe({codec:'h264',container:'mp4',...settings,from,to,copyAudio});
    }
    function checkPlan(plans,advanced=false) {
        const side=from.value, deck=side.toUpperCase(), file=localFiles[side];
        const show=(state,text,settings=false,trim=false)=>{
            preflight.toggleAttribute('data-trim',trim);
            preflight.hidden=!text;
            preflight.dataset.state=state;
            if (preflight.textContent!==text) preflight.textContent=text;
            return {state,text,stop:state==='checking' || state==='blocked',settings};
        };
        if (desktop && side==='b' && staleAV1Picks.has(selected.b))
            return show('blocked',pickAgain);
        if (advanced && !desktop) {
            const soundPlan=chooseProgramAudio(!!plans.length,plans[0]);
            if (!plans.length || soundPlan.blocked) clearProbe();
            if (soundPlan.blocked) return show('blocked',tsAudio.disabled?
                'Check Audio for this browser copy.':'Check Audio to keep for this browser copy.');
        }
        if (unloadingPlayer || !dialog.open || job || !done.hidden || !local() || (!advanced && (plan.checked || workerRecipe())) ||
            (!desktop && !plans.length)) return show('','');
        if (isTransportPreview(file))
            return show('blocked','This is a converted TS preview. Choose the original movie or a lossless TS program copy.');
        if (desktop && !/\.(mp4|mov)$/i.test(file.name))
            return show('blocked','Choose a local MP4, MOV or lossless TS program copy on '+deck+'.');
        const apple=advanced?null:appleSettings();
        if (apple) {
            clearInput();
            if (apple.codec==='av1' && (!appleAV1Route() || file.size>64*1024**2))
                return show('blocked','AV1 requires output B and a local MP4 up to 64 MiB.');
            if (apple.codec==='av1' && !catalystTakeGuard(side).valid())
                return show('blocked','Cannot retain this B. Save it and make room in TapeDeck first.');
            if (apple.transportOutput && (!appleTSRoute() || !apple.keepAudio))
                return show('blocked',appleCodec(apple)+' requires a supported movie source, output B and the AAC audio option.');
            if (selectedTS() || !(/\.(mov|mp4)$/i.test(file.name) || ['video/mp4','video/quicktime'].includes(file.type)))
                return show('blocked','Choose a local MP4 or MOV, or switch to Browser.');
            if (file.size<16 || file.size>256*1024*1024)
                return show('blocked','Choose a local movie up to 256 MiB for on-device encoding.');
            if (plans.length!==1 || plans[0].width || plans[0].height)
                return show('blocked','Use Browser to resize or make two copies. Clear both dimensions and the second target for on-device encoding.',true);
            if (![1500,4000,8000].includes(plans[0].bitrate_kbps))
                return show('blocked','Choose Smaller file, Balanced or Fine detail for on-device encoding.');
            if (apple.hevcHls) return show('selected','Requires compatible 48 kHz AAC. B reviews the encoded HEVC MP4. Save HLS ZIP for the playlist and fragments.');
            return show('selected','File selected. This device checks picture timing, color and audio when you record. See Supported sources & limits.');
        }
        const grant=selected[side], transport=selectedTS();
        if (inspected?.file!==file || inspected.grant!==grant || inspected.transport!==transport) {
            clearInput();
            const control=new AbortController();
            const read=readInput(file,transport,grant,control.signal);
            inspected={file,grant,transport,control,read};
        }
        const target=to.value, quickCopy=!desktop && !advanced && !proposal && side!==target;
        const audio=copyAudio.checked;
        const checkTransport=advanced && (plans[0]?.transportOutput || plans[0]?.privateHevcTS || plans[0]?.privateHevcHLS);
        const transportKey=checkTransport?(plans[0].privateHevcHLS?'hevc-fmp4':plans[0].hlsOutput?'hls':'ts')+plans[0].copyAudio:'';
        const key=side+target+transportKey+(desktop?'grant':quickCopy?JSON.stringify({audio,plans}):
            JSON.stringify(plans,['width','height','bitrate_kbps','bitrateMode','sourceSize','fit720','profile','codec','container','copyAudio','fps','gop']));
        if (probe?.key!==key) {
            clearProbe();
            const control=new AbortController();
            const current=probe={key,control,state:'checking',text:'Checking '+deck+' and recording support…'};
            const finish=(state,text,settings=false)=>{
                if (probe!==current || control.signal.aborted || !dialog.open || from.value!==side || localFiles[side]!==file) return;
                clearTimeout(current.timer);
                Object.assign(current,{state,text,settings});
                refresh();
            };
            const specific=plans.find(p=>['hevc','av1'].includes(p.codec))?.codec;
            const constant=advanced && plans[0]?.bitrateMode==='constant';
            const unknown=()=>constant?
                finish('blocked','Could not confirm constant video bitrate. Choose Target bitrate or retry.',checkingOutput):
                !desktop && specific?
                finish('blocked','Could not verify '+specific.toUpperCase()+' support. Try again or choose H.264 MP4.',checkingOutput):
                finish('unknown','Could not verify recording support. Try again or use FFmpeg.');
            current.timer=setTimeout(()=>{unknown();control.abort();},8000);
            let checkingOutput=false;
            inspected.read.then(async result=>{
                if (control.signal.aborted) return;
                if (desktop) {
                    if (!result) finish('blocked','Use the '+deck+' button to grant access to the original on this Mac.');
                    else finish('ready','Local source selected. FFmpeg checks decoding during recording.');
                } else {
                    checkingOutput=true;
                    const outputs=quickCopy?plans.map(v=>simpleCopy(result.module,side,target,v,audio)):plans.slice();
                    let input=result.input;
                    current.sourceIssue=!!specific && (!input.mainSource || specific==='av1' && !input.mp4);
                    if (advanced && specific && input.mainSource && (specific!=='av1' || input.mp4) && !transport && plans[0].copyAudio) {
                        const audioInfo=await result.module.inspectMovieAudio(file,control.signal);
                        if (control.signal.aborted) return;
                        if (audioInfo.issue) {
                            current.audioIssue=true;
                            return finish('blocked',audioInfo.issue.replace(/^A (?=has|contains)/,deck+' ').replace(/on A[.]$/,'on '+deck+'.')+' Choose No audio for a silent copy or use FFmpeg to convert the sound.');
                        }
                        current.sourceAAC=audioInfo;
                    }
                    if (checkTransport) {
                        if (plans[0].copyAudio) {
                            const audioInfo=await result.module.inspectTransportAudio(file,control.signal);
                            if (control.signal.aborted || probe!==current) return;
                            if (audioInfo.absent && (plans[0].privateHevcTS || plans[0].privateHevcHLS))
                                return finish('blocked','No AAC track. Choose No audio for silent output.');
                            if (audioInfo.issue) return finish('blocked',audioInfo.issue.replace(/^A (?=has|contains)/,deck+' ').replace(/on A[.]$/,'on '+deck+'.')+' Choose No audio for silent output or use FFmpeg to convert the sound.');
                            current.sourceAAC=audioInfo;
                        }
                        const source=await result.module.inspectTransportVideo(file,control.signal);
                        if (control.signal.aborted || probe!==current) return;
                        // Never overwrite the cached preflight for the simple MP4 route.
                        input={...input,source};
                    }
                    if (advanced && plans[0]?.fit720) {
                        const video=[input.source,input,{width:input.videoWidth,height:input.videoHeight}]
                            .find(v=>v?.width && v.height) || deckFormat.video(side);
                        current.fit=fitSoftware720(video);
                        outputs[0]={...plans[0],...current.fit};
                    }
                    if (advanced && outputs.length===1 && result.module.recordingRateLimits) {
                        result.module.recordingRateLimits(input,outputs[0],control.signal).then(limits=>{
                            if (probe!==current || control.signal.aborted || !dialog.open || job || !done.hidden) return;
                            current.rateLimits=limits;
                            if (limits.size) refresh();
                        },()=>{}); // The selected rate still requires its own check.
                    }
                    const support=await result.module.checkRecordingEncoder(input,outputs,control.signal);
                    if (control.signal.aborted) return;
                    if (constant) current.constant=true;
                    else if (advanced && !specific && outputs.length===1) {
                        // Check the optional mode separately. Do not hold up a normal copy or
                        // apply an answer from an older file, route, or set of output settings.
                        const request={...outputs[0],bitrateMode:'constant'};
                        result.module.checkRecordingEncoder(input,[request],control.signal).then(()=>{
                            if (probe!==current || control.signal.aborted || !dialog.open || job || !done.hidden) return;
                            current.constant=true;
                            refresh();
                        },()=>{}); // Unconfirmed mode stays dimmed.
                    }
                    const {trim}=result.input;
                    current.trim=!!trim;
                    const description=trim?(input.conversion?input.conversion+' ':'')+recordingWindow(trim):support;
                    const plan=plans[0];
                    if (checkTransport) {
                        if ((plan.hlsOutput || plan.privateHevcHLS) && (trim?.seconds??input.videoSeconds)>120)
                            return finish('blocked','Choose a local movie up to 120 seconds for HLS.');
                        current.sizeWarning=transportSizeAdvice(trim?.seconds??input.videoSeconds,
                            plan.bitrate_kbps,plan.copyAudio);
                        return finish('ready',current.sizeWarning?description+' '+current.sizeWarning:description);
                    }
                    const large=trim && plans.some(p=>p.bitrate_kbps*1000*trim.seconds/8>64*1024*1024);
                    finish('ready',description+(large?
                        ' At this rate the copy may exceed 64 MiB. Choose a lower bitrate to keep this length.':''));
                }
            }).catch(error=>{
                if (error instanceof RangeError) finish('blocked',error.message,checkingOutput);
                else unknown();
            });
        }
        if (desktop && !advanced && !proposal && probe.state==='ready') {
            const {state,text}=deliveryEditor.macStatus(plans);
            return show(state,text);
        }
        return {...show(probe.state,probe.text,probe.settings,probe.trim),sourceAAC:probe.sourceAAC,
            sourceIssue:probe.sourceIssue || (probe.state==='blocked' && !probe.settings),
            audioIssue:probe.audioIssue,sizeWarning:probe.sizeWarning,constant:probe.constant,rateLimits:probe.rateLimits};
    }
    function refresh() {
        if (originalCurrent && !originalCurrent()) clearOriginalB();
        const review=transportReviews.get(localFiles.b), grant=originalTransports.get(selected.b);
        if (!originalCurrent && dialog.open && review && grant?.file===localFiles.b)
            bindOriginalTransportB(grant.file,grant.ticket,null,review.hevc);
        originalB.hidden=!!job || !originalCurrent;
        const side=from.value, file=localFiles[side], origin=side.toUpperCase(), target=destination();
        if (appleTSOption) {
            if (appleEncoderLocked()) engine.value='browser';
            else if (!appleTSRoute() && [appleTSChoice,appleHlsChoice,appleHevcChoice,appleHevcHlsChoice].includes(engine.value)) engine.value='apple-h264-mp4';
            appleTSOption.hidden=appleTSOption.disabled=!appleTSRoute(appleTSChoice);
            if (appleHevcOption) appleHevcOption.hidden=appleHevcOption.disabled=!appleTSRoute(appleHevcChoice);
            if (appleHevcHlsOption) appleHevcHlsOption.hidden=appleHevcHlsOption.disabled=!appleTSRoute(appleHevcHlsChoice);
            if (appleHlsOption) appleHlsOption.hidden=appleHlsOption.disabled=!appleTSRoute(appleHlsChoice);
        }
        const normal=standard(), replacing=deckOccupied(to.value);
        if (av1Option) av1Option.disabled=av1Option.hidden=!appleAV1Route();
        source.firstChild.textContent=origin;
        const take=encoderTake(side);
        source.lastChild.textContent=take;
        source.title=(local()?'Replace source on ':'Load deck ')+origin+' · '+take;
        source.setAttribute('aria-label',source.title);
        const canEdit=!desktop || normal || deliveryEditor?.folderB();
        const pro=!proposal && canEdit && (!!planLabel || options.open);
        const soundPlan=pro?{}:chooseProgramAudio(!!proposal || (!appleSettings() && !plan.checked && !workerRecipe()));
        const multiple=web()?!!second.value:variants.length>1;
        refreshMPEG2?.();
        saveLong.hidden=!fileMode || !local() || isTransportPreview(file) || !!job || !!proposal ||
            multiple || plan.checked || !done.hidden || !/\.(?:mp4|mov)$/i.test(file.name);
        if(fileMode){
            // Keep the file-only action next to the appropriate delivery preset.
            // It neither changes the deck recipe nor adopts its output fields.
            const eligible=standard() && ['hls','ts'].includes($('out-container')?.value) &&
                $('out-codec')?.value==='h264' && $('out-scan')?.value==='progressive';
            const anchor=pro && options.open ? (eligible?deliveryBox.querySelector('.delivery-top'):useSimple) : intro;
            // The full-file writer has its own format and clock. Keep it reachable
            // even when the short replacement job starts in MP4 mode.
            fileOption.hidden=saveLong.hidden;
            if(!filePanel){
                const movieFile=!!file && /[.]mov$/i.test(file.name);
                const canSetRate=document.querySelector('meta[name="videobench-native-ts"]')?.content===fileDeliveryFlag && !!file && (movieFile || /[.]mp4$/i.test(file.name)) && file.size<=256*1048576;
                fileRoute.options[0].text=movieFile?'Local MOV decoder · AVC color · 1080p':'Custom fps · 720p or 1080p';
                fileRoute.hidden=!canSetRate;
                fileRoute.options[0].disabled=!canSetRate;
                if(!canSetRate || fileChoiceFor!==file)fileRoute.value=canSetRate && !movieFile?'native':'standard';
                fileChoiceFor=file;
            }
            if(anchor && fileOption.previousElementSibling!==anchor)anchor.after(fileOption);
        }
        if(filePanel && !filePanel.current())filePanel.dismiss(true);
        const apple=appleSettings();
        engine.parentElement.hidden=!appleAvailable || !!proposal || plan.checked;
        engine.disabled=!!job || appleEncoderLocked();
        from.parentElement.hidden=to.parentElement.hidden=!!proposal;
        from.disabled=to.disabled=!!job || !!proposal || (!pro && multiple) || plan.checked;
        recover.hidden=true;
        options.hidden=!!apple || !!proposal || workerRecipe() || plan.checked || !canEdit;
        output.hidden=!pro;
        useSimple.hidden=!pro || !!proposal;
        const quickLabel=desktop?'Return to Mac settings':'Quick settings';
        if (useSimple.textContent!==quickLabel) useSimple.textContent=quickLabel;
        label.hidden=pro;
        if (!desktop) {
            const heading=pro?'Advanced settings · '+origin+' → '+target:'Advanced settings';
            if (disclosure.textContent!==heading) disclosure.textContent=heading;
            disclosure.toggleAttribute('data-expanded',pro);
            disclosure.setAttribute('aria-disabled',String(pro));
        }
        limits.hidden=pro;
        if (deliveryEditor) deliveryEditor.sync();
        const heading=$('encoder-title');
        heading.textContent=replay?'Review saved settings':proposal?'Review two encodes':'Encode '+origin+' → '+target;
        heading.setAttribute('aria-label',replay || proposal?heading.textContent:'Encode from '+origin+' to '+target+' · '+take);
        demoMaster.hidden=side!=='a' || deckOccupied('a') || !!job;
        source.disabled=!!proposal;
        advanced.hidden=!!proposal || pro;
        guide.hidden=restoreQuick.hidden=!!proposal;
        limits.open=!!proposal||plan.checked;
        toggle.hidden=!!apple || !!desktop || !!proposal || pro;
        topics.textContent=web()?(normal?'Size, audio and two bitrates':'Size and audio'):
            'Codec, color, timing'+(normal?' and variants':'');
        tips.textContent=web()?'Leave both dimensions blank for automatic sizing.'+(normal?' A second target makes two copies.':''):
            (normal?'Add up to six variants. ':'')+'Lower CRF keeps more detail. Max GOP limits the frames between keyframes.';
        keepSound.hidden=!web();
        keepSound.lastChild.textContent=apple?.hevcHls?'Re-encode mono or stereo AAC (48 kHz required for HLS)':
            apple?.transportOutput?'Re-encode mono or stereo AAC (required for TS)':
            apple?.codec==='av1'?'Copy compatible AAC when present':apple?'Re-encode mono or stereo AAC when present':'Keep original audio when compatible (AAC)';
        if (apple) {
            topics.textContent='Audio and movie settings';
            tips.textContent='On device keeps source timing. Choose Browser for Output fps, sizing or a custom bitrate.';
        }
        trialExport.hidden=!proposal;
        trialExport.disabled=!!job;
        if (proposal) {
            profiles.hidden=true;
            const {start_seconds:offset=0,seconds,variants:copies}=proposal;
            trialExport.textContent=copies.some(v=>workerCodec(v.codec))?'Export worker settings':'Export Mac / CLI settings';
            const blocked=checkPlan(runnable()?copies:[]).stop;
            if (replay) {
                const [v]=copies;
                keepSound.hidden=true;
                label.textContent=[replay.label,v.codec??'libx264',v.preset,
                    v.crf!=null?'CRF '+v.crf:v.bitrate_kbps+' kb/s',
                    v.width?v.width+' × '+v.height:'Source size',v.pixel_format??'yuv420p',
                    v.fps&&v.fps+' fps',v.max_gop!=null&&'Max GOP '+v.max_gop,
                    v.max_b_frames!=null&&v.max_b_frames+' B-frames',
                    v.audio_kbps?'AAC '+v.audio_kbps+' kb/s':'Video only',
                    'A from '+offset+' s '+(seconds==='end'?'to end':'for '+seconds+' s')].filter(Boolean).join(' · ');
                const available=runnable();
                hint.textContent=(workerCodec(v.codec)?'Export this recipe for a worker with the selected encoder. The worker checks support before encoding.':
                    desktop?'Use the saved settings with the Mac encoder.':
                    available?'The browser reuses the target bitrate and size with WebCodecs. The encoder and preset can differ.':
                    'This recipe needs FFmpeg. Export these settings for the Mac or command line. The browser cannot reproduce every setting.')+
                    (available?' A successful run replaces B. Save your current comparison first.':'');
                direct.hidden=!available || !!job || !done.hidden;
                direct.disabled=!!soundPlan.blocked || blocked || !available || !local() || !!task;
                direct.textContent=desktop?'Encode again → Replace B':'Encode in browser → Replace B';
                return;
            }
            label.textContent='Two H.264 copies · '+copies.map(v=>v.bitrate_kbps).join(' / ')+
                ' kb/s · A from '+offset+' s '+(seconds==='end'?'to end':'for '+seconds+' s');
            hint.textContent=!runnable()?'The browser only encodes whole files. Export this exact interval for Mac or CLI.':
                (desktop?'Mac and CLI use x264 fast at source size, video only.':
                    'Browser copies use WebCodecs up to HD. '+(copyAudio.checked?'Compatible AAC is copied.':'Audio copy is off.')+
                    ' Exported settings use x264 fast at source size, video only.')+
                ' This replaces B after both copies finish. Save your current tape first to keep the original comparison.';
            direct.hidden=!runnable() || !!job || !done.hidden;
            direct.disabled=!!soundPlan.blocked || blocked || !local() || !!task || !runnable();
            direct.textContent='Encode both → Replace B';
            return;
        }
        const v=variants[current.selectedIndex];
        if (!v) return;
        const twoRates=web() && !!second.value;
        const count=web()?(twoRates?2:1):variants.length;
        const worker=workerRecipe();
        if (!pro) guide.textContent=worker?'Export settings for a worker. The worker checks the encoder before starting. A and B stay unchanged.':
            plan.checked?'Recipe only. Uncheck the export option to make a copy here.':
            !local()?'Choose a local source for '+origin+' to record to '+target+'.':
            desktop && side==='b' && to.value==='b' && playbackProxy('b') && !canEdit?
                'Folder export needs a checked AV1 original on B. A playback copy alone cannot be exported.':
            (origin===target?'Replace the source on '+target+' after encoding. Save any unsaved original first.':
                (replacing?'Encoding replaces '+target+'.':'Encode directly to '+target+'.')+' '+origin+' stays unchanged.')+
            (web()?' Keep this tab visible.':'')+(normal?'':' For two copies, choose A → B.');
        restoreQuick.hidden=!!job || !done.hidden || !(apple || plan.checked || count!==1 || v.width.value ||
            v.height.value || !copyAudio.checked || (web() ? v.bitrate_kbps.value!=='4000' :
                v.codec.value!=='libx264' || v.mode.value!=='crf' || v.crf.value!=='22' ||
                v.pixel_format.value!=='yuv420p' || v.fps.value || v.audio_kbps.value || v.preset.value!=='fast' ||
                v.max_b_frames.value || v.max_gop.value!=='48' || Number(start.value) || seconds.value));
        interval.hidden=web();
        picker.hidden=web() || !normal;
        pairFields.hidden=!web() || !normal;
        const hardware=v.codec.value.includes('_'), av1=v.codec.value==='libsvtav1';
        if (!web() && (av1 || hardware)) {
            tips.textContent=hardware?'Hardware unverified here. Check the worker’s '+(v.pixel_format.value==='yuv420p10le'?'10-bit HEVC Main 10':'8-bit')+' MP4 test. No automatic software fallback.':
                'SVT-AV1 uses 4:2:0 at 8 or 10 bits. Veryfast, fast, medium and slow request presets 12, 10, 8 and 6.';
        }
        for (const [k,input] of Object.entries(v)) {
            if (k==='box') continue;
            input.parentElement.hidden=web() ? !['width','height','bitrate_kbps'].includes(k)
                : k==='bitrate_kbps'||k==='crf' ? k!==v.mode.value
                : k==='max_b_frames' ? hardware || av1 : hardware && (k==='preset' || k==='mode' ||
                    (k==='pixel_format' && !v.codec.value.startsWith('hevc_')));
        }
        v.width.min=v.height.min=!web() && (hardware || av1)?64:16;
        v.bitrate_kbps.max=web()?20000:1000000;
        v.width.max=web()?1920:3840;
        v.height.max=web()?1920:2160;
        const mode=web()?'bitrate_kbps':v.mode.value;
        const rate=Number(v[mode].value);
        const activeRate=mode==='crf'?[28,22,17].indexOf(rate):[1500,4000,8000].indexOf(rate);
        simple.forEach((b,i)=>b.setAttribute('aria-pressed',String(activeRate===i && (web()||mode==='crf'))));
        profiles.hidden=pro || plan.checked || worker;
        download.hidden=web();
        const size=v.width.value && v.height.value ? v.width.value+' × '+v.height.value : web()?'Auto · up to HD':'Source size';
        const setting=mode==='crf'?'CRF '+rate:(twoRates?[rate,Number(second.value)].sort((a,b)=>a-b).join(' / '):rate)+' kb/s';
        const backend=web()?'This browser':worker?'Worker recipe':desktop?'This Mac':'FFmpeg recipe only';
        const profile=web()?[]:[v.pixel_format.selectedOptions[0].text,v.preset.value,
            v.fps.value && v.fps.selectedOptions[0].text+' fps',
            v.max_gop.value && 'Max GOP '+v.max_gop.value,
            !av1 && !hardware && v.max_b_frames.value && v.max_b_frames.value+' B-frames'];
        label.textContent=[backend,!web() && count>1 && 'Variant '+current.selectedOptions[0].text,
            web()?'H.264':v.codec.selectedOptions[0].text,size,setting,...profile,
            web()?(copyAudio.checked?'Keep compatible AAC':'Video only'):
                !v.audio_kbps.value?'Video only':'AAC '+v.audio_kbps.value+' kb/s'].filter(Boolean).join(' · ');
        if (apple) {
            label.textContent=[appleCodec(apple),'Source size',setting,
                apple.transportOutput?'AAC required':apple.keepAudio?'AAC if present':'Video only'].join(' · ');
            if (!v.width.value && !v.height.value && !twoRates) {
                pairFields.hidden=true;
                for (const key of ['width','height','bitrate_kbps']) v[key].parentElement.hidden=true;
            }
        }
        if (pro) {
            for (const b of simple)b.setAttribute('aria-pressed','false');
            label.textContent=planLabel || deliveryEditor.summary();
            restoreQuick.hidden=true;
        }
        direct.hidden=pro || worker || plan.checked || !!job || !done.hidden;
        const plans=desktop ? variants.map(v=>({codec:v.codec.value,pixel_format:v.pixel_format.value,audio_kbps:v.audio_kbps.value})) :
            (twoRates?[rate,Number(second.value)]:[rate]).map(bitrate_kbps=>({bitrate_kbps,
                width:v.width.valueAsNumber || undefined,height:v.height.valueAsNumber || undefined}));
        const check=pro?null:checkPlan(plans);
        direct.disabled=!!soundPlan.blocked || pro || worker || check.stop || !local() || !!task || isTransportPreview(file) || (!normal && multiple);
        if (check?.stop) guide.textContent=check.state==='checking'?'Checking whether this copy can go to '+target+'…':
            'Encoding to '+target+' is unavailable with this setup. Both decks are unchanged.';
        if (check?.state==='unknown') guide.textContent='Support is unconfirmed. You can retry the check before recording.';
        if (check?.settings && (v.width.value || v.height.value || (!twoRates && rate>1500))) {
            // Keep both target rates when fixing dimensions. Never discard a
            // second copy, override an audio choice or start a recording.
            const sizeOnly=!!(v.width.value || v.height.value);
            recover.hidden=false;
            // A numeric field can commit on blur between pointer down and click.
            // WebKit loses the tap if we replace its text node during that refresh.
            const action=sizeOnly?'Use automatic size':'Try 1.5 Mb/s';
            if (recover.textContent!==action) recover.textContent=action;
            recover.onclick=()=>{
                if (sizeOnly) {
                    v.width.value=v.height.value='';
                    refresh();
                } else setProfile(0);
                preflight.focus();
            };
        } else if (check?.state==='unknown') {
            recover.hidden=false;
            if (recover.textContent!=='Check again') recover.textContent='Check again';
            recover.onclick=()=>{
                clearInput();
                if (desktop) deliveryEditor.checkMac();
                refresh();
                preflight.focus();
            };
        }
        if (!pro && !job && recover.hidden && (check?.state==='blocked' || browserFailure===file)) offerDeviceEncoder();
        // A numeric field commits on blur, between touch down and click.
        // Replacing the tapped text node here can swallow the first tap in WebKit.
        const directLabel=(apple?.transportOutput?(replacing?'Replace B with '+appleCodec(apple):'Encode '+appleCodec(apple)+' → B'):
            replacing?'Replace '+target:'Encode '+origin+' → '+target)+(count>1?' · '+count+' copies':'');
        if (direct.textContent!==directLabel) direct.textContent=directLabel;
        hint.textContent=apple?.codec==='av1'?
            origin+' → B · Upright H.264 MP4 · square pixels · limited BT.709 · 320×180 to 1280×720 · 24 fps · up to 10 s and 64 MiB. One optional AAC track.':
            apple?appleLimits:isTransportPreview(file)?'This is a converted TS preview. Choose a source movie to encode.':
            worker?'Use variant-queue.py capabilities on the worker. A passing test covers a short MP4. Playback depends on the receiving device.':
            plan.checked?'Export settings for Mac or CLI. This saves a recipe without encoding or sending your video.':
            web() && deviceTakes.has(file)?(file.type==='video/webm'?
                'WebM takes support playback and analysis here. Choose an H.264 MP4 take to encode.':
                'Camera and screen takes · H.264 MP4 up to 2 min and 3,600 frames. Compatible AAC is copied when enabled. Otherwise the quick copy is video only.'):
            web() && selectedTS()?(pro?'Selected program → H.264 MP4 or MOV. ':'Selected program → H.264 MP4. ')+
                'Audio requires continuous mono or stereo AAC-LC at 32, 44.1 or 48 kHz in sync with the video. '+
                'Progressive video up to 2 min, 3,600 frames and 256 MiB. Each copy can use up to 64 MiB.':
            web()?(twoRates?'B1 uses the lower rate. Save both copies in TapeDeck. ':'')+
                'MOV or MP4 · H.264, HEVC base layer or ProRes 422. Auto rotates phone video and can step down to 720p. Long movies record from the start, up to 2 min or 3,600 frames, whichever comes first. Input up to 256 MiB. Each copy can use up to 64 MiB.':
            (count>1?'Switch between copies in B.':'The copy loads into '+target+'.')+' Up to 48 MiB of output.';
    }
    function setProfile(i) {
        options.open=false;
        if (planLabel) {
            deliveryEditor.reset();
            simpleSettings();
            plan.checked=false;
        }
        const v=variants[current.selectedIndex];
        done.hidden=true;
        v.mode.value=web()?'bitrate_kbps':'crf';
        v.crf.value=[28,22,17][i];
        v.bitrate_kbps.value=[1500,4000,8000][i];
        meter.reset();
        refresh();
    }
    function choose(i) {
        current.selectedIndex=i;
        variants.forEach((v,j)=>{
            v.box.hidden=i!==j;
            current.options[j].text=(j+1)+' of '+variants.length;
        });
        add.disabled=variants.length===6;
        remove.disabled=variants.length===1;
        refresh();
    }
    function append(crf,copy) {
        if (variants.length>=6) return;
        const box=node('div','encoder-fields');
        const v={box,
            width:number(box,'Width (px)',16,3840,'','Source'),
            height:number(box,'Height (px)',16,2160,'','Source'),
            fps:select(box,'Frame rate (fps)',[['','Source'],['24000/1001','23.976'],24,25,['30000/1001','29.97'],30,50,['60000/1001','59.94'],60]),
            audio_kbps:select(box,'AAC (kb/s)',[['','Silent'],96,128,160,192,256,320]),
            codec:select(box,'Codec',[['libx264','H.264'],['libx265','HEVC'],['libsvtav1','AV1 · SVT'],
                ['h264_videotoolbox','H.264 · VideoToolbox'],['hevc_videotoolbox','HEVC · VideoToolbox'],
                ['h264_nvenc','H.264 · NVENC'],['hevc_nvenc','HEVC · NVENC'],
                ['h264_qsv','H.264 · Intel QSV'],['hevc_qsv','HEVC · Intel QSV']]),
            pixel_format:select(box,'Pixel format',[['yuv420p','4:2:0 8-bit'],['yuv420p10le','4:2:0 10-bit'],
                ['yuv422p','4:2:2 8-bit'],['yuv422p10le','4:2:2 10-bit'],['yuv444p','4:4:4 8-bit'],['yuv444p10le','4:4:4 10-bit']]),
            mode:select(box,'Rate control',[['crf','CRF'],['bitrate_kbps','Target kb/s']]),
            crf:number(box,'CRF',0,51,crf),
            bitrate_kbps:number(box,'Target (kb/s)',1,1000000,4000,'Required'),
            preset:select(box,'Preset','ultrafast superfast veryfast faster fast medium slow slower veryslow default'.split(' ')),
            max_gop:number(box,'Max GOP',1,600,48,'Auto'),
            max_b_frames:number(box,'B-frames',0,16,'','Auto')
        };
        v.preset.value='fast';
        if (copy) for (const k of Object.keys(v)) if (k!=='box') v[k].value=copy[k].value;
        function constrain() {
            const hardware=v.codec.value.includes('_'), av1=v.codec.value==='libsvtav1';
            for (const option of v.preset.options)
                option.disabled=option.hidden=hardware ? option.value!=='default' : av1 ?
                    !['veryfast','fast','medium','slow'].includes(option.value) : option.value==='default';
            if (v.preset.selectedOptions[0].disabled) v.preset.value=hardware?'default':'fast';
            for (const option of v.pixel_format.options)
                option.disabled=option.hidden=av1 || v.codec.value.startsWith('hevc_') ? !option.value.startsWith('yuv420p') :
                    hardware && option.value!=='yuv420p';
            if (v.pixel_format.selectedOptions[0].disabled) v.pixel_format.value='yuv420p';
            if (hardware) v.mode.value='bitrate_kbps';
        }
        v.codec.addEventListener('input',constrain);
        v.codec.addEventListener('change',constrain);
        constrain();
        variants.push(v);
        current.add(new Option(String(variants.length),String(variants.length)));
        extra.append(box);
        choose(variants.length-1);
    }
    function reject(control,message) {
        const i=variants.findIndex(v=>v.box.contains(control));
        if (i!==-1) choose(i);
        advanced.open=true;
        meter.reset(message);
        control.focus();
        return null;
    }
    function integer(input,optional=false) {
        if (optional && !input.value && !input.validity.badInput) return undefined;
        if (!/^\d+$/.test(input.value) || !input.validity.valid) {
            return reject(input,input.parentElement.firstChild.data+' needs a whole number from '+input.min+' to '+input.max+'.');
        }
        return input.valueAsNumber;
    }
    function recipe() {
        const offset=web()?0:integer(start);
        if (offset===null) return;
        const length=web()?undefined:integer(seconds,true);
        if (length===null) return;
        const config={schema:'videobench.sweep.v1',seconds:length ?? 'end',variants:[]};
        if (offset) config.start_seconds=offset;
        for (const v of web()?[variants[current.selectedIndex]]:variants) {
            const row={preset:web()?'fast':v.preset.value};
            for (const key of web()?['bitrate_kbps','width','height']:[v.mode.value,'max_gop','max_b_frames','width','height']) {
                if (key==='max_b_frames' && workerCodec(v.codec.value)) continue;
                const n=integer(v[key],key!==(web()?'bitrate_kbps':v.mode.value));
                if (n===null) return;
                if (n!==undefined) row[key]=n;
            }
            if (!!row.width!==!!row.height) return reject(row.width ? v.height : v.width,'Set both dimensions or clear both for source size.');
            if (web() && row.width*row.height>2073600)
                return reject(v.height,'Choose up to 2,073,600 pixels, for example 1920 × 1080 or 1080 × 1920.');
            const format=web()?'yuv420p':v.pixel_format.value;
            if (row.width%2 && !format.startsWith('yuv444')) return reject(v.width,'Choose an even width for 4:2:0 or 4:2:2.');
            if (row.height%2 && format.startsWith('yuv420')) return reject(v.height,'Choose an even height for 4:2:0.');
            if (format!=='yuv420p') row.pixel_format=format;
            if (!web() && v.codec.value!=='libx264') row.codec=v.codec.value;
            if (!web() && v.fps.value) row.fps=v.fps.value;
            if (!web() && v.audio_kbps.value) row.audio_kbps=Number(v.audio_kbps.value);
            config.variants.push(row);
        }
        if (web()) {
            const rate=integer(second,true);
            if (rate===null) return;
            if (rate!==undefined) {
                const first=config.variants[0];
                if (rate===first.bitrate_kbps) return reject(second,'Choose two different target rates or clear the second target.');
                config.variants.push({...first,bitrate_kbps:rate});
                config.variants.sort((a,b)=>a.bitrate_kbps-b.bitrate_kbps);
            }
        }
        return config;
    }
    current.addEventListener('change',()=>choose(current.selectedIndex));
    add.addEventListener('click',()=>append(18,variants[current.selectedIndex]));
    remove.addEventListener('click',()=>{
        if (variants.length<=1) return;
        const i=current.selectedIndex;
        variants.splice(i,1)[0].box.remove();
        current.remove(current.length-1);
        choose(Math.min(i,variants.length-1));
    });
    editor.addEventListener('input',event=>{
        if (options.contains(event.target) || [from,to,engine].includes(event.target)) return;
        if (options.open && event.target!==tsAudio) options.open=false;
        done.hidden=true;
        meter.reset();
        refresh();
    });
    extra.addEventListener('click',event=>{
        if(event.target===add || event.target===remove){done.hidden=true;meter.reset();refresh();}
    });
    editor.addEventListener('change',event=>{
        if (!options.contains(event.target) && ![from,to,engine].includes(event.target)) refresh();
    });
    download.addEventListener('click',()=>{
        const config=recipe();
        if (!config) return;
        downloadSettings(config);
        meter.reset('Export requested for '+variants.length+(variants.length===1?' variant.':' variants.'));
    });
    function busy(active) {
        if (active) forgetCopies();
        for(const el of [intro,advanced,profiles,toggle,options,output,useSimple,restoreQuick]) el.inert=active;
        close.disabled=active;
        dialog.classList.toggle('record-busy',active);
        stop.hidden=!active;
        refresh();
    }
    function cancel() {
        if (!job || stop.disabled) return;
        stop.disabled=savePartial.disabled=true;
        job.abort();
        if (desktop) desktop.postMessage({op:'cancelEncode'}).catch(()=>{});
        meter.show('stopping');
    }
    // Each native job needs a fresh decision tied to both original deck identities.
    function reviewMetadata(tracks,signal,current) {
        if (!current()) return false;
        const box=node('section','program-sound'), note=node('p','',
            'This copy will omit '+tracks+'. Your original file stays unchanged.');
        const decline=button('Cancel'), omit=button('Encode without metadata');
        box.id='encoder-metadata';
        note.id='encoder-metadata-note';
        decline.id='encoder-metadata-cancel';
        omit.id='encoder-metadata-omit';
        box.setAttribute('role','group');
        box.setAttribute('aria-label','Timed metadata');
        for (const key of [decline,omit]) key.setAttribute('aria-describedby',note.id);
        box.append(note,decline,document.createTextNode(' '),omit);
        return new Promise(resolve=>{
            const listeners=new AbortController(), options={signal:listeners.signal};
            const watch=setInterval(()=>{if (!current()) dismiss();},250);
            function finish(approved) {
                if (listeners.signal.aborted) return;
                listeners.abort();
                clearInterval(watch);
                box.remove();
                meter.panel.hidden=false;
                if (dialog.open && !stop.disabled) stop.focus({preventScroll:true});
                resolve(approved && current());
            }
            function dismiss() { finish(false); }
            signal.addEventListener('abort',dismiss,options);
            dialog.addEventListener('close',dismiss,options);
            for (const side of sides) $(side).addEventListener('change',dismiss,options);
            decline.addEventListener('click',cancel,options);
            omit.addEventListener('click',()=>finish(true),options);
            meter.panel.hidden=true;
            actions.before(box);
            decline.focus({preventScroll:true});
            box.scrollIntoView({block:'center'});
        });
    }
    async function encode() {
        if (job || task || planLabel || options.open || !local() || (proposal ? !runnable() : plan.checked || workerRecipe())) return;
        const input=from.value, output=to.value, target=destination();
        const ref=localFiles[input], control=new AbortController(), signal=control.signal;
        const previous={...deckId}, originals={...files};
        const soundPlan=chooseProgramAudio(true);
        if (soundPlan.blocked) { tsAudio.focus(); return; }
        const transport=selectedTS() && {...recordings[input].selection,audioChoice:soundPlan.choice};
        if(replay && (ref!==replay.a||localFiles.b!==replay.b)) {
            meter.reset('The decks changed. Reopen the saved pair before encoding.');
            return;
        }
        const apple=appleSettings();
        if (apple && (appleEncoderLocked() || (apple.transportOutput && (!appleTSRoute() || !apple.keepAudio)))) return;
        browserFailure=null;
        const keepAAC=!replay && copyAudio.checked;
        const config=proposal || recipe();
        if(!config || (!standard() && (proposal || config.variants.length!==1))) return;
        if (apple && checkPlan(config.variants).stop) return;
        if (!tapeSet.room(input,config.variants.length,output)) {
            preflight.hidden=false; preflight.textContent='Tape full. Save the set or remove an unused entry in TapeDeck.';
            return;
        }
        if (input===output && !confirm('Replace the original on deck '+target+' with its encoded copy? '+
            (desktop?'':'The input stays in the tape picker. ')+
            'Save unsaved recordings first. Files on disk stay unchanged.')) return;
        const sourceA=localFiles.a;
        const appleAVCFromA=apple?.codec==='h264' && engine.value==='apple-h264-mp4' &&
            input==='a' && output==='b' && !fromURL.a && !recordings.a && !replay;
        const packageFromB=apple?.transportOutput && input==='b';
        const standaloneMP4=apple?.container==='mp4' && ['h264','hevc'].includes(apple.codec) &&
            !apple.transportOutput && input==='b' && output==='b' && !deckOccupied('a') && appleFileDecoder();
        const bMoviePlan=packageFromB || standaloneMP4 ? tapeSet.planTS(input,ref) : null;
        if (packageFromB && !bMoviePlan) return;
        const av1Take=apple?.codec==='av1'?catalystTakeGuard(input):null;
        const currentRun=()=>job===control && !signal.aborted && dialog.open;
        const unchanged=()=>from.value===input && to.value===output && localFiles[input]===ref &&
            (!av1Take || av1Take.valid()) && (!bMoviePlan || bMoviePlan.valid()) &&
            sides.every(side=>deckId[side]===previous[side] && files[side]===originals[side]);
        const requestId=++nextId;
        let polling=false, pollTimer, copyDetails='', ready=false, token;
        async function poll() {
            if (!polling || !currentRun()) return;
            try {
                const sample=await desktop.postMessage({op:'encodeProgress',requestId});
                if (polling && currentRun()) meter.native(sample,config.variants.length);
            } catch { return; } // Older shells can still finish an encode.
            if (polling && currentRun()) pollTimer=setTimeout(poll,240);
        }
        job=control;
        pauseLocalWriterForMedia('Encoding');
        busy(true);
        done.hidden=true;
        stop.disabled=false;
        meter.begin();
        try {
            actions.scrollIntoView({block:'nearest'});
            let outputs, nativePair=false, recall=null, quickTakes=0, appleHevcTS, appleHevcHLS;
            const verified=[],timings=[],sound=[],checks=[];
            const inputTracks=transport || apple?[]:await trackBitrates(ref,signal,'export');
            if (!currentRun()) return;
            if (desktop) {
                if(!await selected[input]) throw Error('Use the '+input.toUpperCase()+' button above to choose the original on this Mac.');
                if (!currentRun()) return;
                if (!unchanged()) throw Error('The decks changed. Your new selection was kept.');
                if (input==='b' && output==='b') quickTakes=quickBTakeCount(ref);
                if (quickTakes>=6) throw Error('B has six takes. Save the takes you need and open a new set before encoding.');
                const pending=desktop.postMessage({op:'encode',from:input,to:output,settings:config,requestId});
                polling=true;
                pollTimer=setTimeout(poll,100);
                const reply=await pending;
                polling=false;
                if (!currentRun()) return;
                token=reply?.token;
                if (typeof token!=='string' || !token || !Array.isArray(reply.files) || reply.files.length!==config.variants.length)
                    throw Error('The encoder returned an incomplete set.');
                meter.show('loading');
                nativePair=reply.canSavePair===true;
                outputs=reply.files.map(f=>{
                    timings.push(f.elapsedMs);
                    if(!Number.isSafeInteger(f.size) || f.size<=0 || f.size>48*1024*1024 ||
                        typeof f.base64!=='string' || f.base64.length!==4*Math.ceil(f.size/3))
                        throw Error('The encoder returned an incomplete movie.');
                    const bytes=Uint8Array.fromBase64 ? Uint8Array.fromBase64(f.base64) :
                        unpack(f.base64);
                    if(bytes.length!==f.size) throw Error('Could not read the encoded movie.');
                    return new File([bytes],f.name,{type:'video/mp4',lastModified:f.modified});
                });
                for (const [i,file] of outputs.entries()) {
                    const rows=nativeReadback(reply.files[i].receipt);
                    // An encoder receipt verifies the file, but the player must
                    // also open a picture before replacing even its own source.
                    // HEVC keeps its native playback path.
                    if ((config.variants[i].codec??'libx264')==='libx264') {
                        meter.show('loading','Checking the first picture…',null,i+1,outputs.length);
                        await verifyDeliveryPicture(file,signal,null,null,target);
                        if (!currentRun()) return;
                    }
                    const tracks=await trackBitrates(file,signal,'export');
                    const whole=!config.start_seconds && config.seconds==='end';
                    const video=tracks.find(t=>t.kind==='video');
                    rows[1].observed+=' · '+measuredRate(video?.bps,config.variants[i].bitrate_kbps);
                    if (config.variants[i].audio_kbps)
                        rows[7].observed+=' · '+soundWindow(inputTracks,tracks,whole);
                    rows.push(captionReadback(inputTracks,tracks.length?tracks:null,whole));
                    checks.push(outputCheck(rows,target+(i+1)+' · FFmpeg'));
                    if (!currentRun()) return;
                }
            } else if (apple) {
                const av1=apple.codec==='av1';
                if (av1 && (!appleAV1Route() || replay))
                    throw Error('AV1 requires a local movie and output B.');
                const {file,receipt:m}=av1?
                    await (await import('./quick-encode.js?v=studio1815')).catalystAV1(ref,apple,signal,tsPreview,
                        (n,total)=>{
                            if (!currentRun() || !unchanged() || task) throw Error('The decks changed.');
                            meter.show('encoding','AV1 frame '+n+' of '+total,n/total);
                        }):
                    await recordOnApple(appleBridge,ref,apple,signal,
                    (...args)=>{if(currentRun()) meter.show(...args);},target,
                    tracks=>reviewMetadata(tracks,signal,()=>currentRun() && unchanged()));
                if (!currentRun()) return;
                if (apple.hevcHls) {
                    meter.show('checking','Checking and packaging HEVC HLS fMP4 and AAC…');
                    const {prepareNativeHevcHls}=await import('./engine/private-hevc-hls.mjs');
                    appleHevcHLS=await prepareNativeHevcHls({enabled:appleNativeHevc,movie:file,receipt:m,signal});
                    if (!currentRun()) return;
                    if (appleHevcHLS.reviewB!==file || !unchanged() || task)
                        throw Error('The HEVC review changed. B is unchanged.');
                    copyDetails=' · HEVC HLS fMP4 packaged · MP4 review';
                } else if (apple.transportOutput && apple.codec==='hevc') {
                    meter.show('loading','Verifying HEVC video and AAC in the transport stream…');
                    const {nativeAppleAAC}=await import('./quick-encode.js?v=studio1815');
                    const {preparePrivateHevcB}=await import('./engine/private-hevc-b.mjs');
                    const {readTrack}=await import('./engine/avc-clock.js?v=studio1815');
                    const parsed=await readTrack(file,signal,true);
                    const audio=await nativeAppleAAC(file,signal,m);
                    if (!currentRun() || !unchanged() || task) throw Error('The decks changed.');
                    if (!audio || parsed.turn || parsed.rows.length!==m.frames ||
                        parsed.config.codedWidth!==m.width || parsed.config.codedHeight!==m.height)
                        throw Error('The HEVC or AAC recording could not be verified. B is unchanged.');
                    appleHevcTS=await preparePrivateHevcB({enabled:appleNativeHevc,movie:file,signal,audio,
                        track:{container:'mp4',bytes:m.bytes,frames:m.frames,codec:parsed.config.codec,copiedAudio:true}});
                    if (appleHevcTS.reviewB!==file || !currentRun() || !unchanged() || task)
                        throw Error('The HEVC review changed. B is unchanged.');
                    copyDetails=' · HEVC MP4 review of the TS video';
                } else if (apple.transportOutput) {
                    meter.show('loading','Checking the H.264/AAC transport stream…');
                    const {preparePrivateAppleTSB}=await import('./engine/private-apple-ts-b.mjs');
                    const publish=await preparePrivateAppleTSB({
                        movie:file,receipt:m,hls:apple.hls,signal,isCurrent:()=>currentRun() && unchanged() && !task,
                        prepareDelivery:(_side,ts,_sound,abort)=>checkDeliveryB(ts,abort),
                        verifyStart:tsPreview
                    });
                    publish((ts,install,archive)=>{
                        if (apple.hls && (archive?.file!==ts || !(archive.zip instanceof File))) throw Error('The HLS media changed. B is unchanged.');
                        if (!tapeSet.room(input,1,'b')) throw Error(tapeSet.limit);
                        stop.disabled=true;
                        if (archive) retainSegments(ts,archive.zip);
                        tapeSet.commit(input,[ts],'b',{program:101,pid:256});
                        rememberRecording(ts,previous[input],'b');
                        scanRecording('b',ts,{manual:true,install});
                        changedDeck=true;
                        const save=button(archive?'Save HLS ZIP':'Save TS');
                        applePackageSave(save,ts,sourceA,signal,()=>saveCopy(archive?.zip ?? ts));
                        done.replaceChildren(save,node('p','record-handoff',
                            'MPEG-TS leaves out movie trims. Audio may extend beyond the picture. Keep the original for exact cuts.'));
                        done.hidden=false;
                        meter.finish(archive?'HLS in B · H.264 + AAC · '+archive.count+' TS segment'+(archive.count===1?'':'s'):'MPEG-TS in B · H.264 + AAC');
                    });
                    return;
                }
                const picture={...m,appleHEVC:apple.codec==='hevc' && apple.container==='mp4',appleAVCFromA,
                    appleCodec:(av1 || input==='a' || apple.transportOutput || (standaloneMP4 && bMoviePlan)) &&
                        apple.container==='mp4' ? apple.codec : null};
                outputs=[await openCopy(file,signal,picture,message=>meter.show('loading',message),
                    ()=>currentRun() && unchanged())];
                if (!currentRun()) return;
                const audio=m.hasAudio?(m.audioChannels===2?'Stereo':'Mono')+' AAC · '+(m.audioSampleRate/1000)+' kHz':keepAAC?'No source audio':'Video only';
                sound.push({status:'checked',message:audio+'.'});
                checks.push(outputCheck([
                    ...(m.omittedMetadata?[{option:'Timed metadata',requested:'Omit from copy',resolved:'Confirmed',
                        observed:m.omittedMetadata+' omitted'}]:[]),
                    {option:'Video',requested:appleCodec(apple),resolved:'On device',
                        observed:m.width+' × '+m.height+' · '+m.frames+' frames'},
                    {option:'Rate',requested:apple.bitrateKbps+' kb/s',resolved:'Target',
                        observed:measuredRate(m.videoKbps*1000,apple.bitrateKbps)},
                    {option:'Timing',requested:'Full movie',resolved:'Source timing',
                        observed:(m.firstVideoUs/1e6).toFixed(6)+' – '+(m.videoEndUs/1e6).toFixed(6)+' s'},
                    {option:'Audio',requested:keepAAC?'AAC if present':'Off',resolved:audio,
                        observed:m.hasAudio?(av1?m.audioPackets+' copied packets':m.samples+' samples per channel')+' · ends at '+(m.audioEndUs/1e6).toFixed(6)+' s':'No audio track'}
                ],appleHevcHLS || appleHevcTS?'B · HEVC MP4 review':target+' · Apple'));
            } else {
                const module=await import('./quick-encode.js?v=studio1815');
                if(!currentRun())return;
                outputs=[];
                const copies=config.variants.map(v=>!proposal && input!==output ?
                    simpleCopy(module,input,output,v,keepAAC) :
                    {bitrate_kbps:v.bitrate_kbps,width:v.width,height:v.height,container:'mp4',copyAudio:keepAAC});
                const count=copies.length;
                for (const [i,{bitrate_kbps:kbps,width,height,container,copyAudio}] of copies.entries()) {
                    if (!currentRun()) return;
                    const started=performance.now();
                    const copy=await module.encodeBrowser(ref,{
                        kbps,width,height,container,copyAudio,transport,deviceTake:deviceTakes.has(ref),
                        displayFallback:true,onVerified:track=>verified.push(track),onAudio:info=>{sound[i]=info;}
                    },signal,(n,total)=>{
                        if(currentRun()) meter.show(n===total?'loading':'encoding','Frame '+n+' of '+total,n/total,i+1,count);
                    },(stage,details)=>{
                        if(!currentRun())return;
                        if(stage==='preparing' && details) copyDetails=' · '+details;
                        meter.show(stage,details,null,i+1,count);
                    });
                    if (!verified[i]) throw Error('Unable to verify the encoded movie. '+target+' is unchanged.');
                    const playable=await openCopy(copy,signal,verified[i],
                        message=>meter.show('loading',message,null,i+1,count),
                        ()=>currentRun() && unchanged(),outputs);
                    if (!currentRun()) return;
                    verified[i].elapsedMs=Math.round(performance.now()-started);
                    verified[i].copiedAudio=sound[i]?.status==='copied';
                    checks.push(outputCheck(browserReadback(verified[i],config.variants[i],keepAAC,inputTracks),
                        target+(i+1)+' · Browser'));
                    outputs.push(playable);
                }
            }
            if (!currentRun()) return;
            if (!unchanged() || (replay && localFiles.b!==replay.b))
                throw Error('The decks changed. Your new selection was kept.');
            if (task) throw Error('Another analysis started. Both decks are unchanged.');
            if (desktop) {
                // Commit the exact verified batch once. A receipt error or a
                // cancellation before this point leaves both Mac grants live.
                stop.disabled=true;
                const first=outputs[0];
                const ok=await desktop.postMessage({op:'select',source:'encode',token,side:output,
                    name:first.name,size:first.size,modified:first.lastModified,...(quickTakes?{keepB:true}:{})});
                if (quickTakes && typeof ok?.recall==='string' && ok.recall) recall=ok.recall;
                else if (quickTakes || ok!==true) throw Error('Could not select the recording. Both decks are unchanged.');
                token=null;
                if (!currentRun() || !unchanged() || task) return;
                acceptedRecordings.add(first);
            }
            av1Take?.keep();
            if (appleHevcHLS) {
                const [review]=outputs;
                if (review!==appleHevcHLS.reviewB) throw Error('The HEVC review changed. B is unchanged.');
                if (!tapeSet.room(input,1,output)) throw Error(tapeSet.limit);
                const zip=appleHevcHLS.saveHLS(review,file=>new File([file],
                    file.name.replace(/^VideoBench-(?:HEVC-)?/,'VideoBench-HEVC-'),{type:file.type,lastModified:file.lastModified}));
                stop.disabled=true;
                localPackages.set(review,{file:zip,zip:true,note:'MP4 review · Download saves the original HEVC HLS ZIP.'});
            } else if (appleHevcTS) retainReview(outputs[0],appleHevcTS,false);
            tapeSet.commit(input,outputs,output);
            for (const file of outputs) rememberRecording(file,previous[input],output);
            if (recall) appendMacReview(outputs[0],outputs[0].name,recall);
            else selectDeckFiles(output,outputs);
            if (input===output) quickSource=null;
            changedDeck=true;
            // The modal covers the B selector. Give each output its own save
            // action while the original order and target rates are known.
            done.replaceChildren(handoff,back,compare,quality);
            if (outputs.length===2 && (nativePair || verified.length===2)) {
                rememberEncodePair(desktop ? {recipe:config} : {version:document.body.dataset.playerBuild,tracks:verified},timings);
                const keep=button(desktop || fullFile(localFiles.a)?'Save both in TapeDeck…':'Save tape in TapeDeck…');
                keep.onclick=()=>{ dialog.close(); $('show-tapes').click(); $(desktop?'mac-save-pair':'tape-title').focus(); };
                done.append(keep);
            }
            outputs.forEach((file,i)=>{
                const rate=config.variants[i].bitrate_kbps;
                if (appleHevcHLS) {
                    const save=button('Save HLS ZIP');
                    const original=localPackages.get(file).file;
                    applePackageSave(save,file,sourceA,signal,()=>saveCopy(original));
                    done.append(save,node('p','record-handoff',
                        'B plays the verified HEVC MP4. Extract the VOD playlist, init.mp4 and media fragments together. '+
                        'AAC timing uses MP4 edits. Some players may play extra AAC samples.'));
                    return;
                }
                if (appleHevcTS) {
                    const save=button('Save TS');
                    const original=localPackages.get(file).file;
                    applePackageSave(save,file,sourceA,signal,()=>saveCopy(original));
                    done.append(save,node('p','record-handoff',
                        'B plays the verified HEVC MP4 review. Save TS keeps the transport stream. Its audio can extend beyond the picture.'));
                    return;
                }
                const save=button(outputs.length===1?(file.type==='video/quicktime'?'Save MOV':'Save MP4'):'Save B'+(i+1)+(rate?' · '+rate+' kb/s':' MP4'));
                if (av1Take && input==='b') applePackageSave(save,file,sourceA,signal,()=>saveCopy(file));
                else save.onclick=()=>saveCopy(file);
                done.append(save);
            });
            done.append(...checks);
            if (input!==output) $('start-'+input).value=String(config.start_seconds || 0);
            $('start-'+output).value='0';
            setAnalysisLength(config.seconds==='end'?'':String(config.seconds));
            showRecordingWindow(verified[0]?.trim);
            sync();
            done.hidden=false;
            advanced.open=false;
            const audioNote=sound.length===0?'':sound.every(item=>item.status===sound[0].status)?
                ' '+sound[0].message:' '+sound.map((item,i)=>'B'+(i+1)+' · '+item.message).join(' ');
            meter.finish((outputs.length===1?'Copy ready in '+target+' · '+(outputs[0].size/1048576).toFixed(2)+' MiB'+copyDetails:
                outputs.length+' copies ready. Choose an encode on deck B.')+audioNote);
            status(note.textContent);
            ready=true;
            done.scrollIntoView({block:'nearest'});
        } catch(error) {
            if (currentRun()) {
                if (!apple && web() && !proposal && savedCopies.hidden) browserFailure=ref;
                if (savedCopies.hidden) meter.fail(error);
                else meter.reset(error.message);
                meter.panel.scrollIntoView({block:'nearest'});
            }
        } finally {
            polling=false;
            clearTimeout(pollTimer);
            if (token && !signal.aborted) desktop.postMessage({op:'cancelEncode'}).catch(()=>{});
            if(signal.aborted) meter.reset('Encoding cancelled. Both decks are unchanged. Your settings are ready to retry.');
            else if (!currentRun()) meter.reset();
            job=null;
            busy(false);
            if(ready) reviewRecording();
        }
    }
    source.onclick=()=>$(from.value).click();
    for (const side of sides) $(side).addEventListener('change',()=>{
        if (!dialog.open || job || proposal) return;
        forgetCopies();
        if (from.value===side && quickSource!==localFiles[side]) {
            clearInput();
            simpleSettings();
            resetQuick();
            deliveryEditor.invalidateRoute();
            if (desktop) advanced.open=true;
            else openDelivery();
        }
        changedDeck=true;
        done.hidden=true;
        meter.reset();
        refresh();
    });
    for(const field of [fileRoute,from,to])field.addEventListener('change',()=>{
        if(!filePanel && saveLong.disabled)request++;
    });
    from.onchange=to.onchange=()=>{
        if (job || proposal) return;
        forgetCopies();
        clearInput();
        if (desktop && !standard()) {
            simpleSettings();
            advanced.open=true;
        }
        if (quickSource!==localFiles[from.value]) {
            if (!desktop && options.open) quickSource=localFiles[from.value];
            else if (engine.value==='browser') {
                simpleSettings();
                resetQuick();
                advanced.open=true;
            }
        }
        deliveryEditor.invalidateRoute();
        done.hidden=true;
        meter.reset();
        refresh();
    };
    for (const open of document.querySelectorAll('.deck-encode')) open.addEventListener('click',()=>{
        if (dialog.open) return;
        cancelPreviewStart();
        if (task) {
            if (!task.analysis) return;
            if (task.openingEncoder) return feedback('Waiting for analysis to stop before opening ENC…');
            if (!task.automatic && !task.controller.signal.aborted &&
                !confirm('Stop the current analysis and open ENC? Your clips and start times stay in place. Choose Cancel to keep analyzing.')) {
                feedback('Analysis continues.');
                return;
            }
            // Wait for the queue and the decoder to release this job. Use the
            // normal open path exactly once, after any pending deck changes.
            feedback(task.automatic ? 'Stopping automatic analysis to open ENC…' : 'Stopping analysis to open ENC…');
            task.openingEncoder=true;
            (task.next ??= []).push(()=>open.click());
            task.controller.abort();
            return;
        }
        player.stop();
        proposal=replay=null;
        advanced.open=false;
        done.hidden=true;
        simpleSettings();
        // Re-evaluate the loaded decks after any pending analysis has stopped.
        from.value=encoderDefault(open);
        to.value='b';
        // A new master starts with one H.264 copy. A saved broadcast draft
        // is available under Advanced settings. Never inherit a recipe-only size.
        if (quickSource!==localFiles[from.value] || plan.checked || (!standard() && (second.value || variants.length>1))) resetQuick();
        meter.reset(local()?'':'Choose the original above to begin.');
        if (desktop) deliveryEditor.checkMac();
        dialog.showModal();
        if (!desktop && engine.value==='browser' && !second.value) openDelivery();
        else advanced.open=true;
        refresh();
        dialog.scrollTop=0;
    });
    direct.onclick=encode;
    stop.onclick=cancel;
    dialog.oncancel=e=>{
        if(filePanel){e.preventDefault();filePanel.dismiss();}
        else if(job){e.preventDefault();cancel();}
    };
    window.addEventListener('pagehide',()=>{
        clearInput();
        cancel();
    });
    close.onclick=()=>{if(!filePanel || filePanel.dismiss())dialog.close();};
    compare.onclick=()=>{changedDeck=false;dialog.close();$(files.a && files.b?'compare':'inspect').click();};
    quality.onclick=()=>{changedDeck=false;dialog.close();vmaf.open(true);};
    function saveCopy(f) {
        downloadClip(f,editor);
    }
    deliveryEditor=initDelivery();
    append(22);
    setProfile(1);
}
mountEncoderEditor(select);

// One shelf for the main player and the public test gallery.
function mountTapes() {
    const dialog = $('tape-window'), list = $('local-tapes'), info = $('tape-message');
    const recent = $('recent-tapes');
    const title = $('tape-title'), save = $('save-tape'), open = $('show-tapes');
    const savePair = $('save-pair');
    const catalog = window.testTapes?.items || [];
    $('public-heading').hidden=!catalog.length;
    $('browser-tapes').hidden=!!desktop;
    $('mac-tapes').hidden=!desktop;
    let busy = false, generation = 0;
    $('ts-test-feed').onclick=()=>{
        if (busy || task) return status('Finish the current analysis first.',true);
        showShelf(true);
        if (!['spts','mpts'].includes($('demo-kind').value)) $('demo-kind').value='spts';
        demoHint();
        $('feed-test').open=true;
        $('feed-format').focus();
    };
    $('feed-save').onclick=()=>work(async()=>{
        const plan=feedPlan();
        const filename='VideoBench-'+plan.signal+'-'+$('feed-format').value+'.py';
        try {
            const module=plan.signal==='spts'?await import('./demo-spts.js'):await import('./demo-mpts.js');
            const sender=signalSender(plan,module.default);
            requestDownload(filename,sender,'text/plain');
            display('feed-result','Save '+filename+' and run the command above after starting the receiver.');
        } catch {display('feed-result','The test tape could not be prepared. Reload Test Tapes and try again.');}
    });
    $('feed-run').onclick=()=>work(async()=>{
        if (!localSignal) return;
        const plan=feedPlan(), current=recordings.a?.file || files.a;
        if (current && !broadcastReels.has(current) && !reelFiles.has(current) &&
            !confirm('Replace A and its report with a test recording? B stays loaded.')) return;
        const controller=new AbortController(), started=performance.now();
        const timeout=setTimeout(()=>controller.abort(),15000);
        const progress=()=>{
            const elapsed=(performance.now()-started)/1000;
            $('feed-time').value=Math.min(6,elapsed);
            display('feed-phase',elapsed<.4?'Starting receiver…':elapsed<5.4?
                'Sending and recording '+plan.signal.toUpperCase()+' · '+elapsed.toFixed(1)+' s':'Checking recording and packet timing…');
        };
        display('feed-result','');
        show('feed-progress',true);
        progress();
        const timer=setInterval(progress,250);
        try {
            const response=await fetch('/api/test-signal',{method:'POST',mode:'same-origin',redirect:'error',
                credentials:'omit',cache:'no-store',referrerPolicy:'origin',signal:controller.signal,
                headers:{'X-VideoBench':'1','Content-Type':'application/json'},body:JSON.stringify(plan)});
            if (!response.ok) {
                display('feed-result',response.status===409?'Receiver busy. Try again in a few seconds.':
                    'Could not capture the test stream. Check the local receiver or try unicast UDP.');
                return;
            }
            const {sample,report,sent}=await response.json();
            const raw=JSON.stringify(report), r=readArrivalReport(raw);
            if (typeof sample!=='string' || sample.length>1200000 || r.mode!==plan.mode ||
                !r.sample_sha256 || !Number.isSafeInteger(sent) || sent<1 || sent>1000 || r.accepted<1) throw Error();
            const bytes=Uint8Array.from(atob(sample),c=>c.charCodeAt(0));
            const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
                n=>n.toString(16).padStart(2,'0')).join('');
            if (r.sample_sha256!==sha256 || r.ts_packets*188!==bytes.length || bytes[0]!==0x47) throw Error();
            if (!dialog.open || task) return;
            const file=new File([bytes],'Capture-'+plan.signal+'-'+r.mode+'.ts',{type:'video/mp2t'});
            broadcastReels.add(file);
            dialog.close();
            showSetup(true);
            scanRecording('a',file,{manual:true});
            window.dispatchEvent(new CustomEvent('studio-arrival',{detail:raw}));
            $('ts-arrivals').scrollIntoView({block:'nearest'});
            status('Test stream · '+r.accepted+' of '+sent+' datagrams captured. Open MPEG-TS for timing.',r.accepted!==sent);
        } catch {
            display('feed-result',controller.signal.aborted?'The receiver timed out. Try again.':
                'Could not verify the recording and timing. Your tapes are unchanged.');
        } finally {
            clearInterval(timer);
            clearTimeout(timeout);
            show('feed-progress',false);
        }
    });

    async function captionReel(kind) {
        const damaged=kind==='damaged', clean=kind==='clean', multiplex=kind==='multiplex';
        const pages=clean || kind==='interrupted';
        const external=sides.some(k=>{
            const file=recordings[k]?.file || localFiles[k] || files[k];
            return file && !broadcastReels.has(file) && !reelFiles.has(file);
        });
        const report=tsReport.summary();
        if ((external || (report && !report.sample)) &&
            !confirm('Replace the current decks and report with the caption test? Your original files stay unchanged.')) return;
        display('broadcast-status','Checking both caption recordings…');
        let pair, openReport;
        try {
            if (multiplex) {
                const file=await captionMuxFile();
                pair=[file,file];
            } else {
                const sample=pages ? await import('./demo-teletext.js?v=studio076') :
                    damaged ? await import('./demo-damaged.js?v=studio076') : await import('./demo-flash.js?v=studio076');
                const data=pages?{decks:sample.sizes.map(bytes=>({bytes}))}:parseTransport(sample.report);
                // Undo build-caption-reels.py's paired blocks without remuxing.
                // Both complete original files must pass the normal digest check.
                const bytes=Uint8Array.from(atob(sample.default),c=>c.charCodeAt(0));
                const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
                const raw=await new Response(stream).arrayBuffer();
                pair=data.decks.map((deck,i)=>{
                    const blocks=[];
                    for (let start=i*8192;start<raw.byteLength;start+=16384)
                        blocks.push(raw.slice(start,start+8192));
                    return new File([new Blob(blocks).slice(0,deck.bytes)],sample.names[i],{type:'video/mp2t',lastModified:0});
                });
                if (pages) {
                    for (const [i,file] of pair.entries()) {
                        const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
                        if (Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')!==sample.sha256[i]) throw Error();
                    }
                    // Same bytes on both decks make an explicit clean control.
                    if (clean) pair[1]=new File([pair[0]],'teletext-clean-b.ts',{type:'video/mp2t',lastModified:0});
                } else {
                    openReport=await tsReport.prepareCaptionSample(data,pair,damaged);
                    if (!openReport) throw Error();
                }
            }
        } catch {
            display('broadcast-status','Could not verify the caption test. Use HTTPS or localhost and reload. Your tapes are unchanged.');
            return;
        }
        if (!dialog.open) return;
        if (task) return display('broadcast-status','Finish the current job and retry. Both tapes are unchanged.');
        display('broadcast-status','');
        dialog.close();
        showSetup(true);
        ratings.clear();
        setAnalysisLength();
        for (const [i,side] of sides.entries()) {
            broadcastReels.add(pair[i]);
            pageDemos.set(pair[i],{flash:kind==='flash', initialTicks:kind==='flash' || clean || multiplex ? 135000 : null,
                programs:multiplex?{a:'101:256',b:'202:512'}:null});
            // The 192×112 damaged stream is below the preview decoder limit.
            scanRecording(side,pair[i],{manual:true,reviewOnly:damaged,
                compareFrom:multiplex?(side==='a'?'202:512':'101:256'):null});
        }
        $('ts-tab-captions').click();
        if (multiplex || pages) {
            $('text-delivery').open=multiplex || clean;
            status(multiplex?'A · 101 carries pages 888 and 889. B · 202 carries the same captions without teletext. See Service check.':
                clean?'Clean control · Both tapes carry identical CC1, 708 S1 and pages 888 and 889.':
                'Compare pages 888 and 889 with Next. Watch B recover after 5 seconds.');
            return;
        }
        openReport();
        showTransportSummary();
        if (damaged || desktop) status('Caption and packet review only. Reopen the transport report to inspect the captions.');
    }
    const hostedChoice=()=>hostedTapes.get($('demo-kind').value);
    let pendingTape=null;
    async function openHosted(side) {
        const reel=hostedChoice();
        if (!reel?.single || (side && deckOccupied(side) &&
            !confirm('Replace deck '+side.toUpperCase()+' with this example? The other deck stays loaded.'))) return;
        const id=selectionId,controller=new AbortController();
        pendingTape=controller;
        $('close-tapes').disabled=false;
        display('broadcast-status','Downloading '+reel.title+'…');
        try {
            const file=await hostedFile(reel,0,controller.signal);
            if (!dialog.open || task || id!==selectionId || reel!==hostedChoice()) {
                display('broadcast-status','Selection changed. Choose the tape again.');
                return;
            }
            display('broadcast-status','');
            if (!side) return requestDownload(file.name,file,file.type);
            dialog.close();
            showSetup(true);
            if (reel.ts) return scanRecording(side,file,{manual:true});
            return select(side,[file],{automatic:true});
        } catch {
            if (!controller.signal.aborted) display('broadcast-status','Could not download and verify this tape. Retry or choose another example.');
        } finally { pendingTape=null; }
    }
    dialog.addEventListener('close',()=>pendingTape?.abort());
    $('demo-run').onclick=()=>!busy && (hostedChoice()?.single?work(()=>openHosted('a')):
        $('demo-kind').value==='captions'?work(()=>captionReel('flash')):startDemo($('demo-kind').value));
    $('demo-ts-b').addEventListener('click',()=>{if (hostedChoice()?.single) work(()=>openHosted('b'));});
    $('demo-teletext').onclick=()=>work(()=>captionReel('interrupted'));
    $('demo-damaged').onclick=()=>work(()=>captionReel('damaged'));
    $('demo-clean-pages').onclick=()=>work(()=>captionReel('clean'));
    $('demo-caption-mpts').onclick=()=>work(()=>captionReel('multiplex'));
    async function captionMuxFile() {
        const {captionMultiplex}=await import('./demo-caption-mpts.js');
        return new File([await captionMultiplex()],'VideoBench-caption-mpts.ts',{type:'video/mp2t',lastModified:0});
    }
    $('save-caption-mpts').onclick=()=>work(async()=>{
        display('broadcast-status','Preparing caption MPTS…');
        try {
            const file=await captionMuxFile();
            if (dialog.open) await requestDownload(file.name,file,file.type);
            display('broadcast-status','');
        } catch { display('broadcast-status','Could not prepare the caption MPTS. Retry from HTTPS or localhost.'); }
    });
    $('demo-encode').onclick=()=>!busy && startDemo(hostedChoice()?.id || masterFor($('demo-kind').value),true);
    $('demo-copy').onclick=()=>!busy && startDemo($('demo-kind').value,true,true);
    for (const kind of ['spts','mpts']) {
        const label=kind.toUpperCase();
        $('demo-'+kind).onclick=()=>work(()=>broadcast(kind,false));
        $('save-'+kind).onclick=()=>work(()=>hostedChoice()?.ts?openHosted(null):broadcast(kind,true));
        $('demo-ts-b').addEventListener('click',()=>{
            if ($('demo-kind').value===kind) work(()=>broadcast(kind,false,'b'));
        });
        async function broadcast(kind,download,side='a') {
            const current=recordings[side]?.file || files[side] || (side==='b' && savedB);
            if (!download && current && !broadcastReels.has(current) && !reelFiles.has(current) &&
                !confirm('Replace deck '+side.toUpperCase()+' and its report with the '+label+' example? The other deck stays loaded.')) return;
            display('broadcast-status',(download?'Preparing ':'Opening ')+label+'…');
            let file;
            try { file=await broadcastFile(kind,download); }
            catch {
                display('broadcast-status','Could not open '+label+'. Retry or choose another tape.');
                return;
            }
            display('broadcast-status','');
            if (!dialog.open || task) return;
            if (download) return requestDownload(file.name,file,file.type);
            broadcastReels.add(file);
            dialog.close();
            showSetup(true);
            if (!desktop) return scanRecording(side,file,{manual:true});
            select(side,[file]);
            $('tab-ts').click();
            if (!$('auto-mux').checked) runMeter(side);
        }
    }
    for (const [id,op] of [['mac-open-tape','openLocalTape'],['mac-save-tape','saveLocalTape'],['mac-save-pair','saveLocalPair']]) $(id).onclick=async ()=>{
        if (busy || task || !desktop || (op==='saveLocalPair' && !canSavePair())) return;
        busy=true;
        controls();
        try {
            await desktop.postMessage({op});
            dialog.close();
        } catch(error) {
            message(String(error?.message||error||'Use the File menu for local tapes.').slice(0,200));
        } finally {busy=false;controls();}
    };
    const message = text => { info.textContent = text; };
    const el = (tag,text) => {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
    };
    function action(label, fn) {
        const button = el('button',label);
        button.type = 'button';
        button.onclick = fn;
        return button;
    }
    function newWindow(hash) {
        const link = el('a','New window ↗');
        link.href = '#'+hash;
        link.target = '_blank';
        link.rel = 'noopener';
        return link;
    }
    // Playback can use a MIME-adjusted Blob. Only archive the original
    // selected Files, including the active B variant and its actual name.
    const canSave = () => !savedB && sides.some(k=>files[k]) &&
        sides.every(k=>!fromURL[k] && (desktop || !packetOnly[k] || !!recordings[k]?.video) && (!files[k] || localFiles[k] instanceof File));
    const canSavePair = () => encodePair && canSave() && !!localFiles.a && (desktop || fullFile(localFiles.a)) &&
        variants.length===2 && variants[activeVariant]?.file===localFiles.b;
    function controls() {
        $('demo-kind').disabled = busy;
        $('feed-format').disabled = busy;
        $('ts-test-feed').disabled = busy;
        savePair.hidden = desktop || !canSavePair();
        save.textContent = savePair.hidden ? 'Save tape' : tapeSet.items().length?'Save tape · active report':'Save active only';
        $('mac-save-pair').hidden=!desktop || !canSavePair();
        $('mac-save-tape').textContent=$('mac-save-pair').hidden?'Save local tape…':'Save active only…';
        save.disabled = busy || !canSave();
        for (const button of dialog.querySelectorAll('button:not(#save-tape)')) button.disabled = busy && !(pendingTape && button.id==='close-tapes');
        for (const side of sides) {
            $('shelf-'+side).disabled=busy || $(side).disabled;
            $('delivery-'+side).disabled=busy || $(side).disabled;
        }
        tapeSet.list(busy);
        $('delivery-select').disabled=busy;
        const b=currentBatch();
        $('queue-review').hidden=!b;
        $('queue-review-forget').disabled=busy || !b?.saved;
        $('mac-save-tape').disabled=busy || !canSave() || sides.some(k=>isTransportPreview(localFiles[k]));
    }
    async function work(fn) {
        if (busy || task) return;
        busy = true;
        controls();
        try { await fn(); }
        catch (e) {
            info.hidden=false;
            message(e?.cause==='videobench.tape-bytes.v1' ? 'This window cannot store large video files. Use a regular window or save a tape under 64 MiB.' :
                e?.name === 'QuotaExceededError' ? 'Browser storage is full. Remove a saved tape or free space and retry.' :
                'Could not complete the operation. Check browser storage or the test clip connection.');
        } finally { busy = false; controls(); }
    }
    // Derive notices from the report, including older saves which only
    // have the original flags. A gap in the source clock is not evidence
    // that the browser missed a picture.
    function reportNotes(report) {
        if (!report) return [];
        const sidesWith = flags => ['A','B'].filter((_,i)=>flags?.[i]).join(' and ');
        const partial = sidesWith(report.partial), excerpt = sidesWith(report.truncated);
        const capture = Array.isArray(report.capture) ? report.capture : [];
        const {warning,counts} = captureNotes(capture,report.skipped ?? [],report.identical);
        return [
            partial && 'Partial preview · Capture stopped early on '+partial+'.',
            warning, counts,
            report.seek && 'Seek preview · Timing is approximate.',
            capture.some(m=>m?.overview) && 'Overview · Time sampling covers the selected range.',
            excerpt && 'Selected excerpt on '+excerpt+'.'
        ].filter(Boolean);
    }
    // A paired tape uses the original A/B slots plus the other B file, so an
    // older reader can still load the active comparison. Never infer a run
    // from filenames, a draft recipe, or two manually selected files.
    // The queue export is a local archive. Reopening must never start an
    // encoder, create a live score or change the current pair on a bad import.
    async function loadReview(review) {
        try {
            return await queueReviewStorage('load',review.queue_sha256,review.tracks.length,desktop,undefined,review);
        } catch { return false; }
    }
    function changeReview(save) {
        work(async()=>{
            const b=currentBatch();
            if (!b) return;
            let snapshot=null;
            if (save) {
                const settings=comparisonSettings();
                if (!settings) return message('Check the start times and analysis length first.');
                if (!defaultPreview(settings)) return message('Batch reviews need the original picture and scan settings.');
                try { snapshot=batchSnapshot(b,settings); }
                catch { return message('Return all encodes to the original picture and scan settings before saving.'); }
            }
            try {
                await queueReviewStorage(save?'save':'clear',b.review.queue_sha256,b.outputs.length,desktop,snapshot,b.review);
            } catch {
                return message('Could not '+(save?'save':'remove')+' this review. Check local storage and reopen the verified export. Your previous save is unchanged.');
            }
            if (b!==currentBatch()) return;
            b.saved=snapshot;
            if (!save) for (const item of variants) item.measurement=null;
            b.resume.clear();
            renderReceipt({...b.review,variant:b.review.tracks[batchSlot()].id},b.settings,true);
            message(save?'Review saved on this device. Reopen the same export to resume.':
                'Review removed. The recordings and current comparison are unchanged.');
        });
    }
    $('queue-review-save').onclick=()=>changeReview(true);
    $('queue-review-forget').onclick=()=>changeReview(false);
    function renderReceipt(review,settings,expanded=false) {
        const box=$('tape-review');
        const details=el('details','');
        details.open=expanded || !!settings.vmaf || !!settings.selection || !!settings.readings || !!settings.ratings || !!settings.audio || !!settings.picture || !!settings.likely || !!settings.packets;
        const preview=settings.preview;
        const line=review.queue_sha256?'worker export':preview?coverageLine(preview):settings.vmaf?'full files':'no saved comparison';
        const trackReviews=review.history.filter(h=>h.variant===review.variant);
        const chosen=trackReviews.findIndex(h=>h.review_id&&h.review_id===review.selected_review_id);
        const position=chosen<0?'':reviewPosition(chosen+1,trackReviews.length)+' · ';
        details.append(el('summary','TapeDeck · '+review.variant+' · '+position+line+(settings.vmaf?' · VMAF':'')));
        if (!review.queue_sha256) compareControl(details,settings,{
            name:review.variant+(chosen<0?'':' · Review '+(chosen+1)),hashes:review.verifiedFiles,
            recipe:review.recipe?.variants[review.tracks.findIndex(t=>t.id===review.variant)]});
        showSavedPair(details,settings);
        if (settings.vmaf) showFileMeasurement(details,settings.vmaf,settings.vmaf_graph,settings.selection?.quality);
        if(review.recipe) {
            const i=review.tracks.findIndex(t=>t.id===review.variant);
            offerRecipe(details,{...review.recipe,variants:[review.recipe.variants[i]]},review.variant);
        }
        const saved=review.queue_sha256 && currentBatch()?.saved;
        if (saved) {
            const length=saved.lengthMs===null?'to end':saved.lengthMs/1000+' s';
            details.append(el('strong','Saved review · A '+saved.startMs/1000+' s · '+length));
            for (const [i,{cueMs,report,measurement}] of saved.tracks.entries()) {
                const label=review.tracks[i].id+' · B '+cueMs/1000+' s · ';
                details.append(el('p',review.tracks[i].id+' · '+measurementLine({measurement})));
                if (i===batchSlot() && measurement) {
                    const {vmaf,vmaf_graph,cursor,ratings}=measurement;
                    if (vmaf) showFileMeasurement(details,vmaf,vmaf_graph,cursor);
                    if (ratings) showSavedPair(details,{startMs:[saved.startMs,cueMs],lengthMs:saved.lengthMs,
                        preview:{...report,pairs:report.pairs.map(p=>p.slice(0,2))},ratings});
                }
                if (!report) { details.append(el('p',label+'no saved comparison')); continue; }
                const {timesUs:[a,b],pairs,position}=report;
                const pair=pairs[position];
                const lines=[pairs.length+' pairs',a.length+' / '+b.length+' pictures'];
                if (report.gapStep!=null) lines.push('unpaired picture at step '+(report.gapStep+1));
                else if (pair) lines.push('pair '+(position+1),'A '+a[pair[0]]/1e6+' s','B '+b[pair[1]]/1e6+' s',
                    'hash distance '+pair[2]+'/64','preview MSE '+pair[3].toFixed(2));
                if (report.seek) lines.push('approximate times');
                for (const flag of ['skipped','truncated']) if (report[flag].some(Boolean))
                    lines.push(flag+' on '+sides.filter((s,k)=>report[flag][k]).join(', ').toUpperCase());
                details.append(el('p',label+lines.join(' · ')));
            }
            details.append(el('p','Saved history · '+saved.history.map(([i,n])=>review.tracks[i].id+' ('+n+' pairs)').join(' · ')));
            details.append(el('p','Analyze to refresh the pictures. The player returns to your saved pair when the times and pair map agree.'));
        } else details.append(el('p','Saved cues · A '+settings.startMs[0]/1000+' s · B '+settings.startMs[1]/1000+
            ' s · '+(settings.lengthMs==null?'to end':settings.lengthMs/1000+' s')+'. Analyze to measure the open files.'));
        if(preview) {
            const flags=[preview.seek?'Approximate seek times':'',
                ...['skipped','partial','truncated'].filter(k=>preview[k].some(Boolean))
                    .map(k=>k+' on '+sides.filter((s,i)=>preview[k][i]).join(', ').toUpperCase())].filter(Boolean);
            if(flags.length) details.append(el('p','Capture notes · '+flags.join(' · ')));
        }
        details.append(el('strong','Encoding history · '+review.tracks.length+(review.tracks.length===1?' variant':' variants')));
        for(const [i,t] of review.tracks.entries()) {
            const settings=review.recipe?.variants[i];
            const row=[t.id===review.variant?t.id+' · open':t.id,
                settings?.bitrate_kbps?settings.bitrate_kbps+' kb/s':settings?.crf!=null?'CRF '+settings.crf:null,
                settings?.preset,t.codec,t.width && t.height?t.width+' × '+t.height:null,
                t.frames?t.frames+' frames':null,(t.bytes/1048576).toFixed(2)+' MiB',
                t.attempts?t.attempts+' attempt'+(t.attempts===1?'':'s'):null].filter(Boolean);
            details.append(el('p',row.join(' · ')));
        }
        if(review.history.length) {
            details.append(el('p','Saved reviews · '+review.history.map(h=>!preview && settings.vmaf && h.review_id===review.selected_review_id?
                h.variant+' (VMAF only)':h.variant+' ('+h.pairs+
                (h.pairs===1?' pair)':' pairs)')).join(' · ')));
        }
        details.append(el('small',review.queue_sha256?
            'All recordings match Queue.json · '+(review.pinned?'Checked against supplied SHA-256 ':'Folder SHA-256 ')+review.queue_sha256:
            'Tape '+review.tape_id.slice(0,12)+' · Both open files match this export. Other tracks are listed from the receipt.'));
        box.replaceChildren(details);
        box.hidden=false;
    }
    async function bindReceipt(master,outputs,review,settings,prior) {
        let restoreFailed=false;
        if (review.queue_sha256) {
            const saved=prior===undefined?await loadReview(review):prior;
            if (task || result || master!==localFiles.a || outputs[0]!==localFiles.b) return;
            restoreFailed=saved===false;
            batch={master,outputs,review,settings,saved:saved||null,resume:new Set(saved ? outputs.keys() : [])};
        }
        queuePairs.set(master,new WeakSet(outputs));
        // Reuse the ordinary B slots and their parked comparisons. The
        // receipt follows the selected encode only with its own master.
        if (outputs.length>1) for (const [i,item] of variants.entries()) {
            const id=review.tracks[i].id, spec=review.recipe.variants[i];
            item.title=id+' · '+(spec.crf!=null?'CRF '+spec.crf:spec.bitrate_kbps+' kb/s')+' · '+spec.preset;
            item.review=expanded=>renderReceipt({...review,variant:id},settings,expanded);
            labelVariant(item,false);
        }
        const b=currentBatch(),saved=b?.saved;
        if (saved) {
            $('start-a').value=String(saved.startMs/1000);
            setAnalysisLength(saved.lengthMs===null?'':String(saved.lengthMs/1000));
            for (const [i,item] of variants.entries()) item.cue=String(saved.tracks[i].cueMs/1000);
            $('start-b').value=String(saved.tracks[0].cueMs/1000);
            if (saved.active) {
                await switchVariant(saved.active);
                if (activeVariant!==saved.active) return;
            }
            if (currentBatch()!==b || task || result) return;
            $('split').value=saved.split;
            sync();
        }
        renderReceipt(saved?{...review,variant:review.tracks[saved.active].id}:review,settings,!!saved);
        $('tab-report').click();
        if (restoreFailed) return status('Export verified. Saved review unavailable or stale. Showing original export settings.',true);
        if (settings.vmaf) return status('Verified both files. Saved full-file VMAF is in Report.');
        if (saved) return status('Saved review reopened. Analyze to refresh pictures and resume at a matching pair.');
        status(outputs.length>1?'Verified '+outputs.length+' encodes. Switch on deck B and compare each with the master.':
            'Reopened '+review.variant+' with verified files and saved cues. Open TapeDeck in Report for the recipe and previous measurements.');
    }
    // The shelf remembers the checked transport streams for this window.
    // Do not fetch playlists, persist file handles or change a deck on import.
    const rendition=$('delivery-select'), deliveryStatus=$('delivery-status');
    let deliveries=[];
    function deliveryMessage(text,problem=false) {
        deliveryStatus.textContent=text;
        deliveryStatus.classList.toggle('problem',problem);
    }
    function closeDelivery() {
        deliveries=[];
        rendition.replaceChildren();
        $('delivery-ready').hidden=true;
        $('delivery-badge').textContent='HLS + MPEG-TS';
        $('delivery-stats').textContent='';
        deliveryMessage('Choose the receipt and recordings from one delivery.');
    }
    function forgetDelivery() {
        closeDelivery();
        if (desktop) desktop.postMessage({op:'forgetDelivery'}).catch(()=>{});
    }
    $('delivery-forget').onclick=forgetDelivery;
    function deliveryRate(bps) {
        if (bps>=1e6) return (bps/1e6).toFixed(3)+' Mb/s';
        if (bps>=1000) return (bps/1000).toFixed(1)+' kb/s';
        return Math.round(bps)+' bit/s';
    }
    function deliveryRecording(item) {
        // The packager checks constant picture timing. Use the full video
        // span and verified continuous file, independent of HLS segments.
        const [n,d=1]=item.fps.split('/').map(Number);
        const seconds=item.pictures*d/n;
        return {fps:n/d,seconds,rate:deliveryRate(item.file.size*8/seconds)};
    }
    function describeDelivery() {
        const item=deliveries[rendition.selectedIndex];
        if (!item) return;
        const {fps,seconds,rate}=deliveryRecording(item);
        $('delivery-stats').replaceChildren(
            Number(fps.toFixed(3))+' fps · '+item.pictures+' pictures · '+(item.audio?'AAC':'Video only'),
            document.createElement('br'),
            'TS file avg '+rate+' over '+Number(seconds.toFixed(3))+' s of video',
            document.createElement('br'),
            'HLS avg '+deliveryRate(item.average_bandwidth)+' · HLS peak '+deliveryRate(item.bandwidth));
    }
    rendition.onchange=describeDelivery;
    const deliveryFiles=$('delivery-files'), deliveryFolder=$('delivery-folder');
    $('delivery-pick').onclick=()=>{
        if (desktop) closeDelivery();
        deliveryFiles.click();
    };
    $('delivery-browse').hidden=!!desktop || !('webkitdirectory' in deliveryFolder);
    $('delivery-browse').onclick=()=>deliveryFolder.click();
    for (const input of [deliveryFiles,deliveryFolder]) input.onchange=()=>{
        const chosen=Array.from(input.files);
        input.value='';
        if (!chosen.length || !dialog.open) return;
        work(async()=>{
            closeDelivery();
            const ticket=++generation;
            const cancelled=()=>ticket!==generation || !dialog.open || !!task;
            deliveryMessage('Checking the receipt and local recordings…');
            try {
                const rows=await verifyDeliveryFiles(chosen,{cancelled,progress:(n,total)=>{
                    deliveryMessage('Checked '+n+' of '+total+' recordings…');
                }});
                if (cancelled()) return;
                deliveries=rows;
                for (const row of rows) {
                    const size=row.width+'×'+row.height;
                    rendition.add(new Option(row.id+' · '+size+' · TS avg '+deliveryRecording(row).rate,row.id));
                }
                describeDelivery();
                $('delivery-badge').textContent=rows.length===1?'1 recording':rows.length+' recordings';
                $('delivery-ready').hidden=false;
                deliveryMessage('Recording hashes match the receipt. Choose a deck to load. The other tape stays in place.');
            } catch(error) {
                if (cancelled()) return;
                forgetDelivery();
                deliveryMessage('Could not verify this delivery. '+
                    (error instanceof DOMException ? 'Select the original files again.' : error.message),true);
            }
        });
    };
    for (const side of sides) $('delivery-'+side).onclick=()=>{
        const row=deliveries[rendition.selectedIndex];
        if (!row || busy || task || $(side).disabled) return;
        if (deckOccupied(side) && !confirm('Replace tape '+side.toUpperCase()+
            ' and the current report with '+row.id+'.ts? Saved tapes stay in your archive.')) return;
        dialog.close();
        showSetup(true);
        if (desktop) {
            // Only the native panel can grant a file and prepare its playback copy.
            pendingRendition=row.id;
            try { $(side).click(); } finally { pendingRendition=''; }
        } else {
            select(side,[row.file],{automatic:true});
        }
    };
    const picker=$('library-files'), folder=$('library-folder');
    $('library-open').hidden=!!desktop;
    $('library-pick').onclick=()=>picker.click();
    $('library-browse').hidden=!('webkitdirectory' in folder);
    $('library-browse').onclick=()=>folder.click();
    for(const input of [picker,folder])input.onchange=()=>{
        const chosen=Array.from(input.files);
        input.value='';
        if(!chosen.length || desktop)return;
        work(async()=>{
            message('Checking recordings and settings locally…');
            const ticket=++generation;
            const pin=$('library-pin').value.trim().toLowerCase();
            let verified;
            try {
                verified=await verifyTapeFolder(chosen,{pin,progress:(n,total)=>{
                    if (ticket!==generation || !dialog.open) throw new Error('Cancelled.');
                    message('Checking recording '+n+' of '+total+'…');
                }});
            } catch(error) {
                if (ticket===generation && dialog.open)
                    message('Could not open that export. '+(error?.message || 'Choose one complete export.'));
                return;
            }
            if(ticket!==generation || !dialog.open || task)return;
            const {tape,review,media,outputs}=verified;
            if (review.queue_sha256) review.pinned=!!pin;
            const prior=review.queue_sha256?await loadReview(review):null;
            if(ticket!==generation || !dialog.open || task)return;
            const {settings}=tape;
            const card={originalFiles:true,decks:'ab',title:'TapeDeck '+review.variant,
                a:String(settings.startMs[0]/1000),b:String(settings.startMs[1]/1000),
                span:settings.lengthMs==null?'':String(settings.lengthMs/1000)};
            if(!await restore(media,card,outputs))return;
            $('library-pin').value='';
            await bindReceipt(media.a,outputs,{...review,verifiedFiles:tape.decks.map(d=>d.sha256)},settings,prior);
        });
    };
    // A shelf entry and its media are separate IndexedDB records. Check the
    // stored bytes in order before reusing or exporting a saved measurement.
    // Never write the user's labels, source paths or full quality report.
    // A local preview has no full-file score with source digests. Bind it to
    // both recordings in bounded chunks, including the saved analysis range.
    function previewKey(card,media) {
        return comparisonKey(media,{starts:{a:Math.round(Number(card.a)*1e6),b:Math.round(Number(card.b)*1e6)},
            span:card.span===''?null:Number(card.span),avc:false});
    }
    async function fileHash(file) {
        const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
        return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
    }
    // Verify every output even when only one was scored. Check the bytes
    // before replacing either deck, including same-size file substitutions.
    async function checkRun(run,master,outputs,media,writing) {
        if (!fullFile(master) || !outputs.every(fullFile)) return false;
        const source=await fileHash(master);
        if (writing) run.sourceSHA256=source;
        if (run.sourceSHA256!==source) return false;
        for (const [i,track] of run.tracks.entries()) {
            const hash=await fileHash(outputs[i]);
            if (writing) track.sha256=hash;
            if (track.sha256!==hash) return false;
            const member='quality'+(i+1);
            let m=track.measurement;
            if (!writing && ('graph' in track || member in media)) {
                if (!m || 'vmaf_graph' in m) return false;
                const graph=await loadTapeGraph(track.graph,media[member]);
                if (!graph) return false;
                track.measurement=m={...m,vmaf_graph:graph};
            }
            if ('measurement' in track && !validTrackMeasurement(m,i,[source,hash],track.report?.pairs)) return false;
            if (writing && m?.vmaf_graph) {
                const {vmaf_graph,...summary}=m;
                const entry={},files={};
                await attachTapeGraph(entry,files,vmaf_graph);
                track.measurement=summary;
                track.graph=entry.quality;
                media[member]=files.quality;
            }
        }
        return true;
    }
    async function measuredPair(card,media,transfer=false) {
        // A program receipt describes selected playback. The working set may
        // separately hold the original multiplex. Neither is a portable review.
        const ts='transport' in card;
        if ((ts && (transfer || 'vmaf' in card || 'quality' in card || 'quality' in media)) ||
            !card.originalFiles || card.decks!=='ab' || card.run || media?.other ||
            !sides.every(k=>ts && card.transport?.[k] ? tapeProgram(card.transport[k]) : fullFile(media?.[k]))) return null;
        let preview=null;
        if (card.report!=null) {
            const {pairs,sampleTimesUs,skipped,partial,truncated,seek}=card.report;
            if (!Array.isArray(pairs) || pairs.length>16000 ||
                !pairs.every(row=>Array.isArray(row) && row.length===6)) return null;
            preview={timesUs:sampleTimesUs,pairs:pairs.map(row=>row.slice(0,2)),skipped,partial,truncated,seek};
        } else if (card.experiment!=null) return null;
        const settings={sides,startMs:sides.map(k=>Math.round(Number(card[k])*1000)),
            lengthMs:card.span===''?null:Math.round(Number(card.span)*1000),
            preview};
        if ('selection' in card) settings.selection=card.selection;
        if ('audio' in card) settings.audio=card.audio;
        if ('picture' in card) settings.picture=card.picture;
        if ('likely' in card) settings.likely=card.likely;
        if ('ratings' in card) settings.ratings=card.ratings;
        if (card.hasReadings) settings.readings=card.report?.pairs.map(row=>row.slice(4,6));
        if ('vmaf' in card) settings.vmaf=card.vmaf;
        else if (!settings.readings || !card.previewKey || card.previewKey!==await previewKey(card,media))
            return null;
        if (card.experiment && savedReview(card)) settings.experiment=card.experiment;
        if ('quality' in card || 'quality' in media)
            settings.vmaf_graph=await loadTapeGraph(card.quality,media.quality);
        if (!measuredTapeSettings(settings,card.vmaf?.source_sha256)) return null;
        if (!card.vmaf && !transfer) return {settings};
        const decks=[];
        for (const side of sides) {
            const file=media[side];
            const sha256=await fileHash(file);
            const ext=file.name.split('.').pop().toLowerCase();
            decks.push({side,ext,bytes:file.size,sha256,label:side.toUpperCase()+'.'+ext});
        }
        if (card.vmaf && !tapeVmaf(card.vmaf,decks.map(d=>d.sha256))) return null;
        return {format:'groovy-tape/1',decks,settings};
    }
    async function restore(media,card,queueOutputs) {
        let members;
        try { members=unpackTapeSet(card,media); }
        catch { return message('Incomplete tape set. The current decks are unchanged.'); }
        const original={};
        // Reading a graph must not modify the card if the user cancels.
        const run=card.run && structuredClone(card.run);
        let outputs;
        if (run || media?.other) {
            if (!validBrowserPair(card)) return message('Incomplete experiment. The current decks are unchanged.');
            outputs=run.active ? [media?.other,media?.b] : [media?.b,media?.other];
            if (media?.a?.size!==run.sourceBytes || outputs.some((file,i)=>
                !(file instanceof File) || file.type!=='video/mp4' || file.size!==run.tracks[i].bytes))
                return message('Missing or incomplete encode. The current decks are unchanged.');
            if ('sourceSHA256' in run || run.tracks.some(t=>'measurement' in t || 'graph' in t || 'sha256' in t) ||
                'quality1' in media || 'quality2' in media) {
                const stamp=generation;
                message('Verifying the master, both encodes and their saved measurements…');
                const ok=await checkRun(run,media.a,outputs,media,false);
                if (stamp!==generation || task) return;
                if (!ok) return message('A recording or saved measurement changed. The current decks are unchanged.');
            }
        }
        // A legacy comparison always needs two inputs. New cards also record single-deck saves.
        const expected = card.decks ?? (card.report ? sides.join('') : null);
        const available = sides.filter(k=>media?.[k] != null).join('');
        const restored = {...media}, recovered = [];
        // Older cards can contain a nameless MIME-adjusted slice with all
        // the original bytes. Check its header before touching either deck.
        if (!card.originalFiles && expected === available && available) {
            for (const k of sides) {
                const blob = restored[k];
                if (!(blob instanceof Blob) || blob instanceof File || !blob.size) continue;
                const side = k.toUpperCase();
                const type = await readHeader(blob,side,new AbortController().signal).catch(()=>null);
                if (!type || type !== blob.type) continue;
                const ext = type === 'video/webm' ? 'webm' : type === 'video/quicktime' ? 'mov' : 'mp4';
                restored[k] = new File([blob],'Recovered '+side+'.'+ext,{type});
                recovered.push(side);
            }
        }
        if (task || !available || (expected !== null && expected !== available) ||
            !sides.every(k=>restored[k] == null || (restored[k] instanceof File && restored[k].size))) {
            message('This tape is unavailable. Refresh the shelf and try again.');
            return;
        }
        if ('packets' in card) {
            const entries=card.packets && Object.entries(card.packets);
            if (!entries?.length || !entries.every(([k,saved])=>sides.includes(k) && saved &&
                saved.graph?.leadingBytes===0 && !Object.hasOwn(saved.graph,'audioPID') && saved.sourceHash===card.transport?.[k]?.sourceHash && validPacketSnapshot(saved.graph,card.transport?.[k])))
                return message('The saved packet graph does not match this program. The current decks are unchanged.');
        }
        // A resaved video-only tape can also contain other local sources.
        // Only an explicit playback-only side can omit the original from
        // such a set. Its media must still pass verifyPrograms below.
        const videoOnly=card.videoOnlyDecks;
        if ('videoOnlyDecks' in card && (!['a','b','ab'].includes(videoOnly) ||
            [...videoOnly].some(k=>card.transport?.[k]?.kind!=='selected-video' ||
                members?.some(t=>t.file===media[k]))))
            return message('Invalid saved video selection. The current decks are unchanged.');
        if ('transport' in card) {
            if (desktop) return message('Open this browser program in its original browser library.');
            const stamp=generation;
            message('Checking saved program and video PID…');
            const ok=await verifyPrograms(card,media,createPacketMeter).catch(()=>false);
            if (ok && members) for (const side of sides) {
                const pick=card.transport[side];
                if (!pick || videoOnly?.includes(side)) continue;
                for (const t of members) if (t.program===pick.program && t.pid===pick.pid &&
                    await originalProgramSource(t.file,pick)) {
                    original[side]=t;
                    break;
                }
                if (!original[side]) return message('The original transport recording is missing or changed. Both decks are unchanged.');
            }
            if (stamp!==generation || task) return;
            if (!ok) return message('The saved program or recording changed. The current decks are unchanged.');
        }
        let measured;
        if ('quality' in media || ['vmaf','quality','selection','ratings','audio','picture','likely','hasReadings','previewKey'].some(k=>k in card)) {
            const stamp=generation;
            message('Verifying both recordings for the saved measurements…');
            const pair=await measuredPair(card,media);
            if (stamp!==generation || task) return;
            if (!pair) return message('The saved measurement does not match these recordings. The current decks are unchanged.');
            measured=pair.settings;
        }
        if (tapeSet.items().length ?
            !confirm('Replace the working tape and both decks? Unsaved copies will be lost. Saved tapes stay in your archive.') :
            (files.a || files.b || result) && !confirm('Replace the current decks and report? Saved tapes will stay in your archive.')) return;
        clear();
        tapeSet.restore(members);
        for (const k of sides) if (restored[k]) {
            if (k==='b' && outputs) {
                select('b',outputs,{dropped:!!desktop});
                $('start-b').value=run.tracks[0].cue;
                variants[1].cue=run.tracks[1].cue;
                if (run.active===1) await switchVariant(1);
                encodePair={version:run.version,tracks:run.tracks.map(({report,cue,measurement,graph,sha256,...track},i)=>{
                    variants[i].outcome=report;
                    const preview=report && {timesUs:report.sampleTimesUs,pairs:report.pairs.map(p=>p.slice(0,2)),
                        skipped:report.skipped,partial:report.partial,truncated:report.truncated,seek:report.seek};
                    variants[i].archived={preview,readings:report?.pairs.map(p=>p.slice(4,6)),measurement,
                        startMs:[card.a,cue].map(n=>Math.round(Number(n)*1000)),
                        lengthMs:card.span===''?null:Math.round(Number(card.span)*1000)};
                    return track;
                })};
            } else if (original[k]) {
                scanRecording(k,original[k].file,{manual:true,preferred:{...original[k],cue:card[k]}});
            } else if (card.transport?.[k]) {
                scanRecording(k,restored[k],{manual:true,replay:{
                    pick:card.transport[k],cue:card[k],packets:card.packets?.[k]}});
            } else {
                select(k,k==='b' && queueOutputs ? queueOutputs : [restored[k]],
                    {dropped:!!desktop && k==='b' && queueOutputs?.length>1});
                $('start-'+k).value = card[k];
            }
        }
        setAnalysisLength(card.span);
        sync();
        dialog.close();
        if (run) {
            showArchivedTrack();
            $('tab-report').click();
            status('Loaded both encodes · B'+(run.active+1)+' selected. '+(run.tracks[run.active].report?
                'Report shows the saved counts. Choose Analyze for a fresh preview.':'Analyze to measure this copy.'));
            return;
        }
        const deliveryNote=card.delivery && restored.a && !queueOutputs && !card.transport?.a ?
            deliveryEditor.restore(card.delivery)+' ' : '';
        if (!recovered.length) showArchivedTrial(savedReview(card));
        if (measured || card.packets) {
            const box=$('tape-review'), details=el('details','');
            details.open=true;
            details.append(el('summary','TapeDeck'+(card.vmaf?' · Saved VMAF':'')+
                (card.report?' · '+card.report.pairs.length+' preview pairs':card.packets?' · Saved transport':' · Full files')));
            if (measured) {
                const packets=card.packets && Object.fromEntries(Object.entries(card.packets).map(([k,v])=>[k,v.graph]));
                compareControl(details,{...measured,packets},{name:card.title || 'Saved tape',
                    hashes:measured.vmaf?.source_sha256,key:card.previewKey});
                showSavedPair(details,measured,card.reviewCopy);
            }
            for (const k of sides) if (card.packets?.[k]) showPacketSnapshot(details,k,card.packets[k].graph);
            if (card.vmaf) showFileMeasurement(details,card.vmaf,measured.vmaf_graph,measured.selection?.quality);
            for (const note of reportNotes(card.report)) details.append(el('p',note));
            box.replaceChildren(details);
            box.hidden=false;
            $('tab-report').click();
        }
        const notes = reportNotes(card.report);
        if (recovered.length) notes.unshift('Original filename unavailable on '+recovered.join(' and ')+'.');
        status('Loaded '+card.title+'. '+deliveryNote+(card.vmaf?'Verified full-file VMAF is in Report. ':
            measured?'Saved pair is in Report. ':'')+(measured?.ratings?.length?'Expand “Saved personal ratings” in Report. ':'')+
            (notes.length ? 'Saved preview · '+notes.join(' ')+' ' : '')+
            'Play or run a fresh analysis. Saved measurements stay on the shelf.');
        return true;
    }
    function programLines(card) {
        return sides.flatMap(k=>{
            const p=card.transport?.[k];
            return tapeProgram(p) ? [k.toUpperCase()+' · Program '+p.program+' · Video PID '+p.pid+
                (p.kind==='selected-video' && (!card.tapeSet || card.videoOnlyDecks?.includes(k))
                    ?' · Selected video only':' · Original recording')] : [];
        });
    }
    function exportReport(card) {
        const data={...card.report,notes:reportNotes(card.report)};
        // Limit the public export to the selected IDs and playback scope.
        // Keep file fingerprints local. Sample times remain preview times.
        if (programLines(card).length) data.transport=Object.fromEntries(sides
            .filter(k=>tapeProgram(card.transport[k])).map(k=>{
                const {program,pid,kind}=card.transport[k];
                return [k,{program,pid,kind}];
            }));
        downloadReport(data,'tape-measurements.json');
    }
    function downloadReport(data,filename) {
        const link = el('a','');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,filename==='Tape.json'?0:2)],{type:'application/json'}));
        link.download = filename;
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),2000);
    }
    // Draw in the original aspect ratio, including portrait phone recordings.
    function tapeScreen() {
        const canvas=el('canvas','');
        canvas.width=224;
        canvas.height=126;
        canvas.className='tape-thumb';
        canvas.setAttribute('aria-hidden','true');
        return canvas;
    }
    function fitStill(canvas,source,dimensions) {
        const [w,h]=Array.isArray(dimensions) && dimensions.length===2 &&
            dimensions.every(n=>Number.isFinite(n) && n>0)
            ? dimensions : [source.videoWidth || source.width,source.videoHeight || source.height];
        const scale=Math.min(canvas.width/w,canvas.height/h), ctx=canvas.getContext('2d');
        ctx.fillStyle='#060c10';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(source,(canvas.width-w*scale)/2,(canvas.height-h*scale)/2,w*scale,h*scale);
        canvas.dataset.ready='true';
    }
    function deckStill(side) {
        const index=sides.indexOf(side), frames=result?.sequences?.[index];
        const image=frames?.[Math.floor(frames.length/3)]?.image;
        if (!image) return null;
        const src=el('canvas',''), screen=tapeScreen();
        src.width=image.width;
        src.height=image.height;
        src.getContext('2d').putImageData(image,0,0);
        // Preview grids can be rounded or shared. Prefer the prepared picture,
        // then the source dimensions. Never infer pixel shape from SD size.
        const info=result.metadata?.[result.identical?0:index];
        fitStill(screen,src,info?.sd43 ? [4,3] : info?.picture?.target ?? [info?.width,info?.height]);
        return screen;
    }
    // Older saves have no picture. Read just one visible tape at a time,
    // without seeking either deck, uploading a clip or changing the saved tape.
    let pendingThumb=Promise.resolve(), stopThumb;
    const readers=new WeakMap();
    const visible=new IntersectionObserver(entries=>{
        for (const entry of entries) {
            const canvas=entry.target;
            if (!entry.isIntersecting || !readers.has(canvas)) continue;
            const read=readers.get(canvas);
            readers.delete(canvas);
            visible.unobserve(canvas);
            pendingThumb=pendingThumb.then(async()=>{
                if (!dialog.open || !canvas.isConnected) return;
                await read();
            }).catch(()=>{canvas.hidden=true;});
        }
    },{root:dialog});
    function clearSavedThumbs() {
        for (const screen of list.querySelectorAll('canvas')) visible.unobserve(screen);
    }
    dialog.addEventListener('close',()=>{
        visible.disconnect();
        stopThumb?.();
        recent.hidden=true;
        list.replaceChildren();
        ratings.refreshCollection();
    });
    function videoStill(canvas,file,cue) {
        if (!(file instanceof Blob) || !dialog.open || !canvas.isConnected) { canvas.hidden=true; return; }
        return new Promise(resolve=>{
            const video=el('video',''), url=URL.createObjectURL(file);
            const timer=setTimeout(finish,4500);
            function finish() {
                clearTimeout(timer);
                stopThumb=null;
                video.onloadeddata=video.onseeked=video.onerror=null;
                video.removeAttribute('src');
                video.load();
                URL.revokeObjectURL(url);
                canvas.hidden=!canvas.dataset.ready;
                resolve();
            }
            function draw() {
                try { if (video.videoWidth) fitStill(canvas,video); }
                finally { finish(); }
            }
            stopThumb=finish;
            video.muted=video.playsInline=true;
            video.preload='auto';
            video.onloadeddata=()=>{
                const time=Math.min(video.duration*.85,(Number(cue)||0)+.35);
                if (!(time>0 && Number.isFinite(time))) return draw();
                video.onseeked=draw;
                video.currentTime=time;
            };
            video.onerror=finish;
            video.src=url;
        });
    }
    // Until a decoded picture exists, use the selected PID's measured
    // share. Opening the shelf must never start another native TS decoder.
    function packetStill(canvas,graph) {
        if (!validPacketSnapshot(graph,graph)) { canvas.hidden=true;return; }
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#07181a';
        ctx.fillRect(0,0,224,126);
        ctx.font='600 21px monospace';
        ctx.fillStyle='#e6fff6';
        ctx.fillText('P'+graph.program+' · PID '+graph.pid,10,29);
        graph.bins.forEach((n,i)=>{
            if (!n) return;
            ctx.fillStyle=graph.errors[i]?'#ff946a':'#82e4c3';
            const h=74*graph.video[i]/n;
            ctx.fillRect(16+2*i,112-h,2,h);
        });
        canvas.dataset.ready='packets';
        canvas.title='Original TS · Video PID '+graph.pid+' share by packet section';
    }
    function tapeThumb(card) {
        const canvas=tapeScreen();
        const side=card.decks?.includes('a')?'a':'b';
        if (!card.poster && card.transport?.[side]) {
            packetStill(canvas,card.packets?.[side]?.graph);
            return canvas;
        }
        readers.set(canvas,async()=>{
            if (card.poster instanceof ArrayBuffer && card.poster.byteLength<=65536) {
                const bitmap=await createImageBitmap(new Blob([card.poster],{type:'image/jpeg'}));
                try { fitStill(canvas,bitmap); } finally { bitmap.close(); }
                return;
            }
            const media=await loadTapeMedia(card.id);
            await videoStill(canvas,media.a || media.b,media.a?card.a:card.b);
        });
        visible.observe(canvas);
        return canvas;
    }
    function showCurrentTapes() {
        for (const side of sides) {
            const slot=$('shelf-'+side), file=localFiles[side];
            const old=slot.querySelector('canvas');
            if (old) { visible.unobserve(old); old.remove(); }
            if (!file || fromURL[side]) continue;
            const canvas=deckStill(side) || tapeScreen();
            slot.querySelector('b').after(canvas);
            if (canvas.dataset.ready) continue;
            const recording=recordings[side];
            if (recording && !desktop) {
                packetStill(canvas,recording.savedPackets?.graph ?? meter.snapshot(side,recording.selection));
                continue;
            }
            readers.set(canvas,()=>videoStill(canvas,file,$('start-'+side).value));
            visible.observe(canvas);
        }
    }

    // A historical note is for the shelf only. Never feed it back into
    // measurement, model context, a shared report or a portable Tape.json.
    function tapeNotes(both) {
        const notes=[];
        if (!$('gi-overview').hidden && result && !hasLiveInput()) {
            const data=readings();
            notes.push(both?'Current report · B'+(activeVariant+1):'Current report');
            for (const row of measurementRows(data).slice(0,80))
                notes.push(row.label+' · '+describeReading(row)+' · '+row.scope+' · '+row.explanation);
            if (autoWrite?.summary && autoWrite.result===result && autoWrite.facts===reportFacts(data))
                notes.push('Model interpretation · '+autoWrite.summary.slice(0,2400));
        }
        const suggestion=both && delivery.snapshot();
        if (suggestion) {
            const {goal,advice,rows}=suggestion;
            const conditions=[{size:'Smallest file',time:'Shortest encode time',error:'Lowest preview error'}[goal.priority],
                goal.shape,goal.needAudio && 'audio required',goal.needCaptions && 'caption track required',
                goal.maxMiB && goal.maxMiB+' MiB maximum'].filter(Boolean);
            notes.push('Delivery goal · '+conditions.join(' · '));
            rows.forEach(({evidence,warnings},i)=>{
                const {fileBytes,elapsedMs,shared,samples,commonMse}=evidence;
                notes.push('B'+(i+1)+' · '+fileBytes+' bytes · '+(elapsedMs==null?'Time unknown':elapsedMs+' ms')+
                    ' · '+(shared==null?'Coverage unknown':shared+'/'+samples+' shared previews')+
                    (commonMse==null?'':' · RGB MSE '+Number(commonMse.toPrecision(5)))+
                    (warnings?' · Check capture warnings':''));
            });
            notes.push('Local suggestion · '+advice);
        }
        return notes.map(line=>line.slice(0,3000));
    }
    function localCard(card) {
        const row = el('article','');
        row.append(tapeThumb(card),el('strong',card.title));
        if (Number.isFinite(card.created)) {
            const date=new Date(card.created);
            if (Number.isFinite(date.getTime())) {
                const time=el('time',date.toLocaleString());
                time.dateTime=date.toISOString();
                const saved=el('small','Saved ');
                saved.append(time);
                row.append(saved);
            }
        }
        row.append(el('small',card.summary));
        for (const line of programLines(card)) row.append(el('small',line));
        if (card.delivery) row.append(el('small','Saved delivery settings · Open Encode to review'));
        if (Array.isArray(card.localNotes) && card.localNotes.length && card.localNotes.length<=88 &&
            card.localNotes.every(line=>typeof line==='string' && line.length<=3000)) {
            const details=el('details','');
            details.className='tape-notes';
            details.append(el('summary','Notes at save time · This device'));
            for (const line of card.localNotes) details.append(el('p',line));
            row.append(details);
        }
        if (card.reviewCopy) row.append(el('small','Annotated MP4 settings · Analyze again to restore'));
        if (card.report) row.append(el('small',card.report.pairs.length+' pairs · '+card.report.samples.join(' / ')+' samples · saved preview'));
        if (card.ratings?.length) row.append(el('small',card.ratings.length+' personal ratings in this saved revision'));
        if (typeof card.ratingKey==='string' && /^[a-f0-9]{64}$/.test(card.ratingKey)) {
            // The saved revision stays immutable. The shelf also links to
            // the ongoing collection, including votes made after saving.
            const link=el('section','');
            row.append(link);
            ratingStorage(card.ratingKey,null).then(votes=>{
                ratingExchange(link,card.ratingKey,null,()=>votes||[]);
            }).catch(()=>{ link.textContent='Could not open local ratings.'; });
        }
        const notes = reportNotes(card.report);
        if (notes.length) {
            const detail = el('small',notes.join(' '));
            if (card.report.partial?.some(Boolean) || card.report.skipped?.some(Boolean)) detail.className='capture-warning';
            row.append(detail);
        }
        const bar = el('div','');
        bar.append(action('Load',()=>work(async()=>{
            const media = await loadTapeMedia(card.id);
            await restore(media,card);
        })),newWindow('saved-'+card.id));
        if (card.report) bar.append(action('Report ↓',()=>exportReport(card)));
        if (card.picture || card.packets) row.append(el('small','Saved graphs · '+
            [card.picture && 'Picture',card.packets && 'Original TS'].filter(Boolean).join(' · ')));
        if ((card.vmaf || card.previewKey) && !('transport' in card)) {
            row.append(el('small',card.vmaf?'Saved VMAF · Load to verify. Tape.json includes '+
                (card.report?'preview times, ':'')+'file fingerprints and '+(card.quality?'scores with graphs.':'scores.'):
                'Saved pair · Tape.json includes preview times, the pair map and file fingerprints.'));
            bar.append(action('Tape.json ↓',()=>work(async()=>{
                const stamp=generation;
                message('Checking the saved files…');
                const media=await loadTapeMedia(card.id);
                const pair=await measuredPair(card,media,true);
                if (stamp!==generation || !dialog.open) return;
                if (!pair) return message('Could not verify the saved measurement against both recordings.');
                if (!pair.decks.every(d=>['mp4','mov','webm'].includes(d.ext)))
                    return message('TapeDeck transfer supports MP4, MOV and WebM. Load this tape here to review its score.');
                if (new Blob([JSON.stringify(pair)]).size>4*1024**2)
                    return message('This report exceeds the 4 MiB Tape.json limit. The full graphs stay on this device. Analyze a shorter interval to transfer.');
                downloadReport(pair,'Tape.json');
                message('Keep Tape.json with copies of the original files named '+pair.decks.map(d=>d.label).join(' and ')+'. Use tapedeck record to save a revision.');
            })));
        }
        if (card.run) {
            const run=card.run;
            if (!validBrowserPair(card)) row.append(el('small','Incomplete experiment. Reopen the original files.'));
            else {
                row.append(el('small','WebCodecs · VideoBench '+run.version));
                run.tracks.forEach((track,i)=>{
                    const slot='B'+(i+1), report=track.report;
                    const measured=!!report;
                    row.append(el('small',slot+(i===run.active?' selected':'')+' · '+track.targetKbps+
                        ' kb/s target · '+track.width+' × '+track.height+' · '+track.codec+' · '+
                        (track.copiedAudio===true?'Original AAC':'Video only')+' · '+track.bytes+' bytes · '+track.frames+' frames · Start '+track.cue+' s · '+
                        (measured ? coverageLine(report) : 'No saved comparison')+
                        (track.measurement?.vmaf?' · Saved VMAF, load to verify':' · No saved VMAF')+
                        (track.measurement?.ratings?.length?' · Ratings saved':'')));
                    if (measured) {
                        const notes=reportNotes(report);
                        if (notes.length) row.append(el('small',slot+' · '+notes.join(' ')));
                        bar.append(action(slot+' report ↓',()=>exportReport({report})));
                    }
                });
            }
        }
        if (card.experiment) {
            const draft=savedReview(card);
            if (draft) {
                row.append(el('small','Bitrate test · '+card.experiment.rates.join(' / ')+' kb/s · Pair '+(draft.observed.peak.pairIndex+1)));
                bar.append(action('Recipe ↓',()=>downloadSettings(draft.trial.recipe)));
            } else row.append(el('small','Recipe unavailable. Choose Analyze to verify this tape.'));
        }
        bar.append(action('Delete',()=>work(async()=>{
            if (!confirm('Delete “'+card.title+'” and its saved media and report from this browser?')) return;
            await tapeTransaction('readwrite',(cards,blobs)=>{ cards.delete(card.id); blobs.delete(card.id); });
            await refresh();
            message('Deleted from this browser.');
        })));
        row.append(bar);
        return row;
    }
    async function refresh(savedId) {
        const stamp = ++generation;
        try {
            const rows = await tapeTransaction('readonly',cards=>cards.getAll());
            if (stamp!==generation || !dialog.open) return;
            rows.sort((a,b)=>b.created-a.created);
            clearSavedThumbs();
            list.replaceChildren(...rows.map(localCard));
            recent.hidden=!rows.length;
            if (!rows.length) list.append(el('p','No tapes saved yet.'));
            const key = savedId ? 'saved-'+savedId : location.hash.slice(1);
            const index=rows.findIndex(row=>key==='saved-'+row.id);
            if (index>=0) {
                list.children[index].classList.add('selected');
                if (!savedId) list.children[index].querySelector('button').focus();
            }
            return index>=0;
        } catch {
            if (stamp!==generation || !dialog.open) return;
            recent.hidden=true;
            list.replaceChildren(el('p','Local storage is unavailable. You can still use public tapes.'));
            save.disabled = true;
        }
    }
    save.onclick = ()=>saveCurrent(false);
    savePair.onclick = ()=>saveCurrent(true);
    const saveCurrent = both=>work(async()=>{
        if (!canSave() || (both && !canSavePair())) return;
        dialog.scrollTop=0;
        const label = title.value.trim();
        if (!label) { message('Give this tape a name.'); title.focus(); return; }
        if (!updateLength() || !sides.every(k=>$('start-'+k).checkValidity())) {
            message('Check the start points and analysis length on the decks first.'); return;
        }
        const created = Date.now(), id = crypto.randomUUID();
        const media = {a:localFiles.a,b:localFiles.b};
        const report = both || result?.encodeOrder ? null : (tapeReport() ?? variants[activeVariant]?.outcome ?? null);
        const summary = both ? 'A · '+media.a.name+' @ '+$('start-a').value+'s · '+
            ($('span-seconds').value?$('span-seconds').value+' s':'To end') :
            sides.filter(k=>media[k]).map(k=>k.toUpperCase()+' · '+media[k].name+' @ '+$('start-'+k).value+'s').join('   /   ');
        const card = {title:label,created,id,summary,originalFiles:true,decks:sides.filter(k=>media[k]).join(''),a:$('start-a').value,b:$('start-b').value,span:$('span-seconds').value,report};
        if ($('tape-notes').checked && !$('tape-notes-option').hidden) {
            const notes=tapeNotes(both);
            if (notes.length) card.localNotes=notes;
        }
        if (both) {
            const tracks=variants.map((item,i)=>({...encodePair.tracks[i],
                cue:i===activeVariant?card.b:item.cue,report:item.outcome ?? null}));
            card.run={format:'groovy-webcodecs/1',version:encodePair.version,sourceBytes:media.a.size,active:activeVariant,tracks};
            if (!validBrowserPair(card)) return message('Check both start points and the length. If a report no longer fits, compare that encode again.');
            media.other=variants[1-activeVariant].file;
            for (const [i,track] of tracks.entries()) {
                const measurement=trackMeasurement(i);
                if (measurement) track.measurement=measurement;
            }
            message('Verifying the master and both encodes before saving…');
            if (!await checkRun(card.run,media.a,variants.map(v=>v.file),media,true))
                return message('A score or rating does not match this encode. Compare again before saving.');
        } else {
            const draft=deliveryEditor.snapshot();
            if (draft) card.delivery=draft;
            const memo=comparisonSnapshot() && trial.snapshot();
            if (memo && savedReview({...card,experiment:memo})) card.experiment=memo;
            const {score,graph,view}=activeTapeEvidence();
            if (view.readings && ratings.key()) card.ratingKey=ratings.key();
            if (score || (view.readings && canSavePreview(media))) {
                if (view.selection) card.selection=view.selection;
                if (view.reviewCopy) card.reviewCopy=view.reviewCopy;
                if (view.audio) card.audio=view.audio;
                if (view.picture) card.picture=view.picture;
                if (view.likely) card.likely=view.likely;
                if (view.ratings) card.ratings=view.ratings;
                // Local tapeReport already holds both readings in each row.
                if (view.readings) card.hasReadings=true;
            }
            if (score) {
                card.vmaf=score;
                if (graph) await attachTapeGraph(card,media,graph);
            } else if (card.hasReadings) {
                message('Checking the saved pair against both recordings…');
                card.previewKey=await previewKey(card,media);
            }
        }
        if (!desktop && !both) {
            const saved={};
            for (const k of sides) {
                const r=recordings[k];
                if (media[k] && r?.video===media[k]) {
                    if (fromURL[k] || hlsSegments.has(r.file) || hlsSegments.has(media[k]))
                        return message('Choose a local TS recording to save a program.');
                    // Keep the original multiplex graph when reopening a
                    // video-only copy. Never relabel the copy as the source.
                    if (savedVideoOnly(r)) card.videoOnlyDecks=(card.videoOnlyDecks ?? '')+k;
                    saved[k]={...r,graph:r.savedPackets?.graph ?? (savedVideoOnly(r)?null:meter.snapshot(k,r.selection))};
                }
            }
            if (Object.keys(saved).length) {
                if ('vmaf' in card) return message('Save transport selections separately from full-file VMAF.');
                message('Checking transport recordings and selected video…');
                card.transport={};
                try {
                    for (const k of Object.keys(saved)) {
                        const program=card.transport[k]=await saveProgram(saved[k],media[k]);
                        const graph=saved[k].graph;
                        if (graph && validPacketSnapshot(graph,program))
                            (card.packets??={})[k]={sourceHash:program.sourceHash,graph};
                    }
                } catch {
                    return message('Could not verify the selected program. Reopen the local TS recording and try again.');
                }
            }
        }
        if (card.vmaf) {
            message('Verifying both files before saving VMAF…');
            if (!await measuredPair(card,media))
                return message('Could not verify VMAF for these files. Run VMAF again before saving.');
        }
        message('Saving the selected recordings and measurements…');
        // Keep the selected program picture even when this browser cannot play TS.
        // Only the local card gets the still. It is never part of a report or export.
        const picture=deckStill(media.a?'a':'b');
        if (picture) {
            const jpeg=await new Promise(done=>picture.toBlob(done,'image/jpeg',.8));
            if (jpeg) card.poster=await jpeg.arrayBuffer();
        }
        const members=tapeSet.items().slice();
        // A local input can still be on the deck without having been pinned.
        // An isolated TS video is a playback view. Keep its original mux too.
        let next=Math.max(0,...members.map(t=>t.id));
        for (const side of sides) {
            const source=tapeSet.forSide(side);
            if (source && !tapeSet.find(source,members) && (members.length || source.program || source.camera))
                members.push({...source,id:++next,parent:null,role:'source'});
        }
        if (members.length>64) return message('This tape has more than 64 entries. Remove an unused entry before saving.');
        packTapeSet(card,media,members);
        if (members.length) card.summary=members.length+' on tape · '+card.summary;
        const inline=await saveTapeMedia(card,media);
        $('tape-notes').checked=false;
        title.value = '';
        const listed=await refresh(id);
        const saved=both?' Both encodes and their settings saved.':
            (report?' Preview saved.':'')+(card.vmaf?' Full-file VMAF saved.':'')+
            (card.ratings?.length?' Personal ratings saved.':'')+
            (card.delivery?' Delivery settings saved.':'')+(card.reviewCopy?' Annotated MP4 settings saved.':'');
        const where=listed?' Find it under Recent tapes.':' Could not confirm the listing. Reopen TapeDeck before saving again.';
        message(['Saved “'+label+'” in this browser.'+(members.length?' '+members.length+' on tape.':'')+where+saved+
            (inline?' Private windows can lose this tape when closed. Keep the originals.':''),...reportNotes(report)].join(' '));
    });
    for (const item of catalog) {
        if (!['alpine','current','orbit'].includes(item.id)) continue;
        const row = el('article',''), bar = el('div','');
        const image = el('img','');
        image.src = item.poster_url; image.alt = '';
        const m = item.alignment;
        row.append(image,el('strong',item.title),el('small','8 s · A 360p / B 180p'),
            el('small','Pairs of 192 · CLI '+m.rustPairs.length+' · FFmpeg '+m.matched));
        bar.append(action('Load both',()=>work(async()=>{
            message('Opening '+item.title+'…');
            const controller = new AbortController();
            try {
                const inputs = await Promise.all([360,180].map(async h=>{
                    const address = 'https://ensomnia.net/hls-video-gallery/media/'+item.id+'/deck-'+h+'.mp4';
                    const data = await loadFeed(address,{signal:controller.signal});
                    return new File([data.file],item.title+' '+h+'p.mp4',{type:'video/mp4'});
                }));
                message('');
                await restore({a:inputs[0],b:inputs[1]},{title:item.title,a:'0',b:'0',span:''});
            } finally { controller.abort(); }
        })),newWindow('tape-'+item.id));
        const link = el('a','Stream & stats ↗');
        link.href = './?video='+item.id;
        link.target = '_blank';
        link.rel = 'noopener';
        bar.append(link);
        row.append(bar);
        if (location.hash==='#tape-'+item.id) row.classList.add('selected');
        $('public-tapes').append(row);
    }
    function shelfView(tests) {
        $('test-library').hidden=!tests;
        $('my-library').hidden=tests;
        $('test-tapes-toggle').setAttribute('aria-pressed',String(tests));
        $('my-tapes-toggle').setAttribute('aria-pressed',String(!tests));
        info.hidden=tests;
        $('shelf-heading').textContent=tests?'Test Tapes':'TapeDeck';
        if (tests) showSignalGrid();
        else showCurrentTapes();
        dialog.scrollTop=0;
    }
    $('test-tapes-toggle').onclick=()=>shelfView(true);
    $('my-tapes-toggle').onclick=()=>shelfView(false);
    recent.onclick=()=>{
        if ($('my-library').hidden) shelfView(false);
        const heading=$('recent-heading');
        heading.focus({preventScroll:true});
        heading.scrollIntoView({block:'start'});
    };
    for(const side of sides) $('shelf-'+side).onclick=()=>{
        if (busy || task) return;
        dialog.close();
        $(side).click();
    };
    function showShelf(tests=false) {
        if (task || dialog.open) return;
        player.stop();
        display('broadcast-status','');
        for(const side of sides) {
            const slot=$('shelf-'+side), pick=$(side);
            const label=side==='a'?'Choose reference':'Choose encodes';
            const source=recordings[side]?.file || localFiles[side] || files[side] || (side==='b' && savedB);
            const name=source && source===savedB ? savedB.name+' · Stats only' : source?.name || (source ? 'Loaded clip' : label);
            slot.querySelector('span').textContent=name;
            slot.title=source ? name+' · '+label : label;
            slot.setAttribute('aria-label',slot.title);
            slot.classList.toggle('loaded',!!source);
        }
        message(desktop?'Open a tape folder in a new window or save the active decks to a folder you choose.':
            canSave() ? 'Save copies of the active decks and start points.'+
                (result || variants[activeVariant]?.outcome?' Includes the preview report.':'') :
            'Choose a clip, reopen a saved tape or try a built-in example in Test Tapes.');
        if (canSavePair()) message('Save both encodes with their master, settings, cues, previews and personal ratings. '+
            variants.map((v,i)=>'B'+(i+1)+(trackMeasurement(i)?.vmaf?' includes full-file VMAF and graphs.':' has no saved VMAF.')).join(' '));
        else if (trial.snapshot() && comparisonSnapshot()) message(info.textContent+' Includes the bitrate test and its measured pair.');
        if (!desktop) for (const k of sides) if (recordings[k]?.video)
            message(info.textContent+' Deck '+k.toUpperCase()+(savedVideoOnly(recordings[k])
                ? ' keeps only the saved video. The original transport stream is unavailable.'
                : ' keeps the source recording, program and video PID.'));
        if (!canSavePair() && fileMeasurement()) message(info.textContent+' Includes full-file VMAF scores and graphs for this pair.');
        else if (!canSavePair() && canSave() && sides.every(k=>localFiles[k])) {
            const eligible=sides.every(k=>!recordings[k] && fullFile(localFiles[k]));
            message(info.textContent+(eligible?
                ' No VMAF graphs in this save. Run VMAF on this pair first to include them.':
                ' Only complete original files can save VMAF graphs.'));
        }
        if (canSave() && deliveryEditor.snapshot()) message(info.textContent+(canSavePair()?
            ' Choose '+save.textContent+' for the delivery settings.':' Includes your delivery settings.'));
        if (reviewCopy.snapshot() && comparisonSnapshot()) message(info.textContent+(canSavePair()?
            ' Choose '+save.textContent+' for the Annotated MP4 settings.':' Includes your Annotated MP4 settings.'));
        $('tape-notes').checked=false;
        $('tape-notes-option').hidden=desktop || !(canSave() || canSavePair()) || !tapeNotes(canSavePair()).length;
        if (!desktop && tapeSet.items().length) message(info.textContent+' Saves the sources and encodes listed below with the active decks.');
        if (savedB) message('B is saved on disk. To save a tape, open a compatible MP4, MOV or WebM on B, or eject B to save A alone.');
        shelfView(tests);
        dialog.showModal();
        controls();
        if (!desktop) refresh();
        if (tests) dialog.querySelector('#public-tapes .selected button')?.focus();
    }
    $('close-tapes').onclick = ()=>dialog.close();
    dialog.oncancel = e=>{if (busy && !pendingTape) e.preventDefault();};
    open.onclick = ()=>showShelf(false);
    $('show-signals').onclick = ()=>showShelf(true);
    new MutationObserver(controls).observe(open,{attributes:true,attributeFilter:['disabled']});
    if (/^#(shelf|test-tapes|signals|tape-(alpine|current|orbit)|saved-[a-f0-9-]{36})$/.test(location.hash)) showShelf(/^#(?:test-tapes|signals|tape-)/.test(location.hash));
    function updateSpines() {
        for (const side of sides) {
            $('pick-'+side).querySelector('.tape-thumb')?.remove();
            if (!localFiles[side] || fromURL[side]) continue;
            const canvas=deckStill(side);
            if (canvas) $('name-'+side).after(canvas);
        }
    }
    return {bindReceipt,updateSpines};
}
const tapeShelf=mountTapes();
function openChecks() {
    if (['#analyzers','#gsi'].includes(location.hash) && !document.querySelector('dialog[open]')) {
        $('options-open').click();
        if (extraOptions.open && location.hash==='#gsi') {
            $('gsi').scrollIntoView({block:'center'});
            $('gsi-install').focus({preventScroll:true});
        }
        if (extraOptions.open) history.replaceState(history.state,'',location.pathname+location.search);
    }
}
window.addEventListener('hashchange',openChecks);
openChecks();

// Generated by tools/signal-thumbnails.py. Only decode when Test Tapes opens.
function signalSheet() {
    return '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';
}
