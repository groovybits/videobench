// Instrument bay. No clip names, URLs or measurements leave the page.
import {mountCadence,readout} from './cadence.js?v=gap133';
export {readout};
import {analyzeAudio,createMeter} from './audio-meter.js?v=audio070';
import {videoOffsets,estimateDrift,rehearseHandoff} from './sync.js?v=handoff153';

const get = id => document.getElementById(id);
const ink = ['#87e6cc','#ffb787'];
const sides = ['a','b'];
const letter = i => i ? 'B' : 'A';
const ms = n => Number.isFinite(n) ? (n>0?'+':'') + n.toFixed(1)+' ms' : '—';
const sec = n => (n/1000).toFixed(3)+' s';
const db = n => (Number.isFinite(n) ? n.toFixed(1) : '−∞')+' dBFS';
const field = n => Number.isFinite(n) ? Number(n.toFixed(6)) : '';

function add(host, tag, cls='', label='') {
    const el=document.createElement(tag);
    if (cls) el.className=cls;
    el.textContent=label;
    host.append(el);
    return el;
}
function key(host, label, action) {
    const button=add(host,'button','console-key',label);
    button.type='button';
    button.addEventListener('click',action);
    return button;
}
function stats(host, items) {
    const list=add(host,'dl','readings');
    for (const [name,value] of items) {
        const box=add(list,'div');
        add(box,'dt','',name);
        add(box,'dd','',value);
    }
}
function selectBay() {
    const tabs=[...document.querySelectorAll('.selector [role=tab]')];
    function activate(tab) {
        for (const item of tabs) {
            const selected=item===tab;
            item.setAttribute('aria-selected',String(selected));
            item.tabIndex=selected ? 0 : -1;
            get(item.getAttribute('aria-controls')).hidden=!selected;
        }
        get(tab.getAttribute('aria-controls')).dispatchEvent(new Event('benchactive'));
    }
    for (const [i,tab] of tabs.entries()) {
        tab.addEventListener('click',()=>activate(tab));
        tab.addEventListener('keydown',event=>{
            const n=tabs.length;
            const index={ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[event.key];
            if (!Number.isInteger(index)) return;
            event.preventDefault();
            activate(tabs[index]);
            tabs[index].focus();
        });
    }
    // Preserve existing deep links even when their panel starts collapsed.
    function reveal(hash) {
        // Preserve bookmarked links from the earlier combined page.
        const legacy = /^#(?:bay-|tab-)?(quality|signals|filters|setup|settings|limits-details|method)(?:-panel)?$/.exec(hash);
        if (legacy) {
            const key=legacy[1];
            const id=['quality','signals','filters'].includes(key)?key+'-panel':key==='settings'?'setup':key;
            location.replace('./tools.html#'+id);
            return;
        }
        const target=get(hash.slice(1));
        const bay=target?.closest('.bay');
        if (!bay) return;
        activate(get(bay.getAttribute('aria-labelledby')));
        const details=target.closest('details');
        if (details) details.open=true;
        target.scrollIntoView({block:'start'});
    }
    document.addEventListener('click',e=>{
        const link=e.target.closest('a[href^="#"]');
        if (link) reveal(link.hash);
    });
    window.addEventListener('hashchange',()=>reveal(location.hash));
    reveal(location.hash);
}
// Keep the static scale and measurements separate from the moving read head.
// Unobserving discarded canvases also releases their cached bitmap and samples.
const traces = new WeakMap();
const traceSizes = new ResizeObserver(entries => {
    for (const {target} of entries) traces.get(target)?.();
});
function emptyPanel(panel) {
    for (const chart of panel.querySelectorAll('.trace canvas')) {
        traceSizes.unobserve(chart);
        traces.delete(chart);
    }
    panel.replaceChildren();
}

function trace(host, label, color, rows, limits, axes, clock, jump, focus) {
    const box=add(host,'figure','trace');
    const title=add(box,'figcaption');
    add(title,'b','',label);
    const current=add(title,'span');
    const chart=add(box,'canvas'), base=document.createElement('canvas');
    const axis=add(box,'div','axis');
    for (const text of axes) add(axis,'span','',text);
    const [low,high]=limits;
    const wave='min' in (rows[0] || {}), rms=!wave && high===0 && low===-80;
    const unit=wave?'FS':rms?'dBFS':'ms';
    const tick=n=>Number(n.toFixed(1))+' '+unit;
    const available=p=>Number.isFinite(p.y);
    const missing=rows.filter(p=>!available(p)).length;
    const gaps=rows.filter(p=>p.gap).length;
    chart.setAttribute('role','img');
    chart.setAttribute('aria-label',label+' · '+axes.join(' · ')+' · '+unit+
        ' · '+missing+(missing===1?' missing estimate':' missing estimates')+
        ' · '+gaps+(gaps===1?' gap':' gaps'));
    const pen=chart.getContext('2d'), ctx=base.getContext('2d');
    let width,height,left,right,top,bottom,scale,hover,selected;
    if (Number.isInteger(focus) && available(rows[focus])) {
        selected=rows[focus];
        current.textContent='A '+selected.timeLabel+' · '+selected.offsetLabel;
        chart.setAttribute('aria-label',chart.getAttribute('aria-label')+' · Marked window '+current.textContent);
    }
    const x=p=>left+p*(right-left);
    const y=v=>bottom-(bottom-top)*(Math.min(high,Math.max(low,v))-low)/(high-low);
    function paint() {
        if (!width) return;
        pen.drawImage(base,0,0,width,height);
        const p=hover || selected;
        if (!p) return;
        const u=x(p.x);
        pen.fillStyle='#e0fff4aa';
        pen.fillRect(u-.5,top,1,bottom-top);
        if (available(p)) {
            pen.beginPath(); pen.arc(u,y(p.y),3,0,2*Math.PI);
            pen.fillStyle='#f2fffa'; pen.fill();
            pen.strokeStyle='#10292b'; pen.stroke();
        }
        if (!hover) return;
        const value=!available(p)?'No estimate':wave?p.min.toFixed(3)+'…'+p.y.toFixed(3)+' FS':
            rms?(p.y<=-80?'≤ −80 dBFS':db(p.y)):ms(p.y);
        const text=sec(clock(p.x))+' · '+value+(p.gap?' · Gap before':'');
        pen.font='bold 11px monospace';
        const w=Math.min(width-4,pen.measureText(text).width+12);
        const l=Math.max(2,Math.min(width-w-2,u<w+8?u+7:u-w-7));
        const t=available(p) && y(p.y)<height/2?height-20:2;
        pen.fillStyle='#040d12'; pen.fillRect(l,t,w,18);
        pen.fillStyle=color; pen.fillRect(l,t,2,18);
        pen.fillStyle='#effffb'; pen.fillText(text,l+6,t+13,w-10);
    }
    function render() {
        const w=chart.clientWidth,h=chart.clientHeight;
        if (!w || !h) return;
        width=w; height=h; scale=Math.min(2,window.devicePixelRatio || 1);
        chart.width=base.width=Math.round(width*scale);
        chart.height=base.height=Math.round(height*scale);
        ctx.scale(scale,scale); pen.scale(scale,scale);
        ctx.font='10px monospace';
        left=Math.min(width*.35,Math.ceil(Math.max(...limits.map(v=>ctx.measureText(tick(v)).width)))+8);
        const timed=height>=54;
        top=7; bottom=height-(timed?17:7); right=width-5;
        ctx.fillStyle='#07151a'; ctx.fillRect(0,0,width,height);
        const ground=ctx.createLinearGradient(0,0,0,height);
        ground.addColorStop(0,'#153339'); ground.addColorStop(1,'#0a1e23');
        ctx.fillStyle=ground; ctx.fillRect(left,0,right-left,height);
        const divisions=Math.max(2,Math.min(8,Math.floor((right-left)/54)));
        for (let i=0;i<=divisions*4;i++) {
            const u=x(i/(divisions*4));
            ctx.fillStyle=i%4?'#51797980':'#426667b0';
            if (!(i%4)) ctx.fillRect(u,top,1,bottom-top);
            ctx.fillRect(u,bottom,1,i%4?2:5);
        }
        // Use measured deck time, not the number of retained pictures.
        if (timed) {
            ctx.textAlign='center'; ctx.fillStyle='#a8c8ce';
            const spacing=(right-left)/divisions;
            for (let i=1;i<divisions;i++) {
                const value=Number((clock(i/divisions)/1000).toFixed(3))+' s';
                if (ctx.measureText(value).width+5 < spacing)
                    ctx.fillText(value,x(i/divisions),height-2);
            }
        }
        ctx.textAlign='right'; ctx.textBaseline='middle';
        for (const v of [low,high]) {
            ctx.fillStyle='#a8c8ce'; ctx.fillText(tick(v),left-5,y(v),left-7);
            ctx.fillStyle='#396069'; ctx.fillRect(left,y(v),right-left,1);
        }
        if (low<0 && high>0) {
            ctx.fillStyle='#679591'; ctx.fillRect(left,y(0),right-left,1);
            if (Math.min(y(0)-top,bottom-y(0))>11) ctx.fillText('0',left-5,y(0));
        }
        // Shade only the unobserved interval. Never draw a line across it.
        for (const [i,p] of rows.entries()) {
            if (available(p) && !p.gap) continue;
            const prev=rows[i-1]?.x ?? p.x, next=rows[i+1]?.x ?? p.x;
            const a=x(p.gap?prev:(prev+p.x)/2), b=x(p.gap?p.x:(p.x+next)/2);
            ctx.fillStyle='#ffbb6440'; ctx.fillRect(a,top,Math.max(2,b-a),bottom-top);
            ctx.fillStyle='#ffd294'; ctx.fillRect((a+b)/2-1,1,2,4);
        }
        ctx.strokeStyle=color; ctx.fillStyle=color; ctx.lineJoin='round'; ctx.lineCap='round';
        ctx.lineWidth=wave?Math.max(1,Math.min(4,(right-left)/rows.length*.82)):1.8;
        let connected=false;
        ctx.beginPath();
        for (const p of rows) {
            if (!available(p)) {connected=false; continue;}
            const u=x(p.x),v=y(p.y);
            if (wave) ctx.moveTo(u,y(p.min));
            else if (!connected || p.gap) ctx.moveTo(u,v);
            ctx.lineTo(u,v);
            if (!wave && (rows.length<(right-left)/5 || !connected || p.gap)) {
                ctx.fillRect(u-1.6,v-1.6,3.2,3.2);
            }
            connected=true;
        }
        ctx.stroke();
        paint();
    }
    traces.set(chart,render);
    traceSizes.observe(chart);
    function nearest(event) {
        const pos=(event.clientX-chart.getBoundingClientRect().left-left)/(right-left);
        let lo=0,hi=rows.length-1;
        while (lo<hi) {
            const mid=(lo+hi)>>1;
            if (rows[mid].x<pos) lo=mid+1;
            else hi=mid;
        }
        return rows[lo && pos-rows[lo-1].x<rows[lo].x-pos?lo-1:lo];
    }
    chart.className='seekable';
    const probe=e=>{if (width) {hover=nearest(e);paint();}};
    const leave=()=>{hover=null;paint();};
    chart.addEventListener('pointermove',probe);
    chart.addEventListener('pointerdown',probe);
    chart.addEventListener('pointercancel',leave);
    chart.addEventListener('pointerleave',leave);
    if (!jump) return;
    const widthFor = key => rows.reduce((w,row)=>Math.max(w,row[key].length),0);
    const timeWidth=widthFor('timeLabel'), offsetWidth=widthFor('offsetLabel');
    const slider=add(box,'input');
    slider.type='range'; slider.min=0; slider.max=rows.length-1;
    slider.setAttribute('aria-label',label+' sample');
    slider.addEventListener('input',()=>jump(rows[slider.value].pair));
    chart.addEventListener('click',event=>{if (width) jump(nearest(event).pair);});
    return index=>{
        const point=rows[index];
        if (!point) return;
        selected=point;
        readout(current,'A ',[point.timeLabel,timeWidth],' · ',[point.offsetLabel,offsetWidth]);
        slider.value=index;
        slider.setAttribute('aria-valuetext',current.textContent);
        paint();
    };
}

function streams(host,result) {
    const grid=add(host,'div','console-grid');
    for (const [i,seq] of result.sequences.entries()) {
        const card=add(grid,'article','meter side-'+i);
        add(card,'h3','','Deck '+letter(i)+(i?' · Encode':' · Reference'));
        if (!seq.length) {add(card,'p','','Empty deck');continue;}
        const info=result.metadata?.[i];
        const {width,height}=seq[0].image;
        const span=seq.at(-1).timeUs-seq[0].timeUs;
        const rate=span>0 ? ((seq.length-1)*1e6/span).toFixed(2) : '—';
        const items=info ? [
            ['Display size',info.width+' × '+info.height],['Duration',sec(info.duration*1000)],
            ['Container',info.mime],['Input',info.remote?'URL excerpt':'Local file'],
            ['File size',(info.bytes/1048576).toFixed(2)+' MiB'],
            ['File average',(info.bytes*8/info.duration/1e6).toFixed(2)+' Mb/s']
        ] : [['Input','Test pattern']];
        const local=info?.fileDecode || info?.queue || info?.ts;
        items.push(['Preview',width+' × '+height],['Sample count',seq.length],
            ['First picture',sec(seq[0].timeUs/1000)],['Last picture',sec(seq.at(-1).timeUs/1000)],
            ['Observed rate',rate+' Hz'],['Capture',info?.overview?'Overview':result.seek?'Time sampling':info?.decoded?(local?'Local FFmpeg':'Mac decoder'):info?.avc?'AVC decoder preview':'Presentation'],
            ...(info?.decoded ? [[local?'Decoded pictures':'Mac decoded frames',info.decoded]] : info?.avc ? [['AVC decoded frames',info.retained]] : [
                ['Browser frames',info?.presented??'—'],['Browser drops',info?.dropped??'—'],
                ['Callback counter gaps',info?.callbackMisses??'—']]),
            ['Paired',result.pairs.length || '—'],['Capture gaps',result.skipped[i]?'Possible':'None reported']);
        stats(card,items);
        const deltas=seq.slice(1).map((s,k)=>(s.timeUs-seq[k].timeUs)/1000);
        const peak=deltas.reduce((high,v)=>Math.max(high,v),1);
        const origin = seq[0].timeUs;
        const at = fraction => (origin + fraction*span) / 1000;
        trace(card,'Sample intervals · ms',ink[i],deltas.map((v,k)=>({
            x:(seq[k+1].timeUs-origin)/Math.max(1,span),y:v,gap:!!seq[k+1].interrupted
        })),[0,peak*1.05],[sec(at(0)),'Max '+peak.toFixed(1)+' ms',sec(at(1))],at);
    }
    add(host,'p','caveat','File average includes all tracks. Browser totals can include repeat displays. Callback gaps count missing presentation numbers. A final picture can go missing without a counter gap. Verify suspected losses with a native decode. See Signals for timing and color metadata.');
}

function soundCard(host, track, index, saveRows) {
    const {channels,channelCount,peakDb,rmsDb,hotSamples,silencePct,correlation,sampleRate,duration,start}=track;
    stats(host,[['Sample peak',db(peakDb)],['RMS',db(rmsDb)],['Render rate',sampleRate+' Hz'],
        ['Channels',channelCount],['Quiet time',silencePct.toFixed(1)+'%'],['At full scale',hotSamples],
        ['L/R correlation',correlation===null?'—':correlation.toFixed(3)],['Measured',sec(duration*1000)]]);
    const csv=['channel,bin_start_s,bin_end_s,min,max,rms_linear'];
    const clock=p=>(start+duration*p)*1000;
    const axes=[sec(clock(0)),'Time',sec(clock(1))];
    for (const [k,c] of channels.entries()) {
        const name=channelCount===1?'Mono':k?'Right':'Left';
        const width=track.binFrames;
        const at=i=>start+Math.min(i*width/sampleRate,duration);
        const rows=Array.from(c.rms,(v,i)=>{
            csv.push([k+1,at(i),at(i+1),c.min[i],c.max[i],v].map(field).join(','));
            return {x:(i+.5)/c.rms.length,min:c.min[i],y:c.max[i]};
        });
        trace(host,name+' · peak '+db(c.peakDb),ink[index],rows,[-1,1],axes,clock);
        trace(host,name+' · RMS '+db(c.rmsDb),ink[index],Array.from(c.rms,(v,i)=>({
            x:(i+.5)/c.rms.length,y:20*Math.log10(Math.max(.0001,v))
        })),[-80,0],axes,clock);
    }
    key(host,'Save '+letter(index)+' levels ↓',()=>saveRows(csv,'videobench-audio-'+sides[index]+'.csv'));
}

function handoffCard(panel,result,points,sound,seek) {
    const box=add(panel,'details','pv-review');
    add(box,'summary','','Rehearse a primary / spare handoff');
    add(box,'p','caveat','A is primary, B is spare. This checks the last second of these recordings. Nothing switches on air.');
    const label=add(box,'label','caveat');
    const confirm=add(label,'input');
    confirm.type='checkbox';
    confirm.autocomplete='off';
    label.append(' Both recordings show the same program and their zero times refer to the same instant.');
    const reading=add(box,'p','caveat');
    const decision=add(box,'p');
    decision.setAttribute('role','status');
    const controls=add(box,'div','pa-controls');
    const cue=key(controls,'Cue last second',()=>seek(cueIndex));
    for (const side of sides) key(controls,'Preview '+side.toUpperCase(),()=>{
        // At a one-sided gap the other picture control is disabled. An
        // explicit preview request cues an existing pair, never a synthetic one.
        if (!get('gap-badge').hidden) seek(cueIndex);
        get('mode-'+side).click();
    });
    add(box,'p','caveat','Preview from a gap cues a matched pair. Use Play and switch pictures manually. Choose sound separately on the speaker.');
    let cueIndex=0;
    function refresh(){
        const plan=rehearseHandoff(result,points,{commonClock:confirm.checked,sound});
        cue.hidden=plan.first==null;
        cueIndex=plan.first??points.length-1;
        reading.textContent=(plan.count ? plan.count+' pairs · Median B − A '+ms(plan.offset)+
            ' · Spread '+plan.spread.toFixed(1)+' ms · ' : '')+
            (sound===null?'Picture only. Audio unchecked.':'Includes the measured audio check.');
        decision.textContent=plan.reason ? 'Delay withheld. '+plan.reason : plan.hold ?
            'Try delaying '+plan.hold+' by '+Math.abs(plan.offset).toFixed(1)+' ms (about '+plan.frames.toFixed(1)+' pictures).' :
            'Median offset is within 2 ms. No added delay suggested.';
    }
    // Never carry the operator's confirmation across a new comparison,
    // a switch between encodes or a fresh sound measurement.
    box.addEventListener('toggle',()=>{
        confirm.checked=false;
        if (box.open) refresh();
    });
    confirm.addEventListener('change',refresh);
}

export function mountConsole({files,seek,stop,saveRows,inspectGap,audioChanged}) {
    const cadence=mountCadence(get('cadence-panel'),{seek,stop,saveRows,inspectGap});
    selectBay();
    const sources=get('streams-panel'), sound=get('audio-panel'), sync=get('sync-panel');
    const idle=document.querySelectorAll('.bay .idle');
    const driftByTracks = new WeakMap();
    let task,tracks=[],buttons=[],scans=[],cursor,result,position=0,gapSample=null,timing=null;
    // WebKit requires resume() in the original user gesture, before picture
    // analysis yields. Share one silent context only for this run's two scans.
    let audioContext=null, audioReady=null;
    function releaseAudio() {
        audioContext?.close().catch(()=>{});
        audioContext=audioReady=null;
    }
    function prepareAudio() {
        if (audioContext || !globalThis.AudioContext || !globalThis.AudioWorkletNode) return;
        try {
            audioContext=new AudioContext();
            audioReady=audioContext.resume().catch(()=>{});
        } catch { releaseAudio(); }
    }
    function clear() {
        task?.abort(); task=null;
        releaseAudio();
        get('instruments').hidden=true;
        tracks=[]; buttons=[]; scans=[]; cursor=null; result=null; position=0; gapSample=null; timing=null;
        for (const el of idle) el.hidden=false;
        for (const el of [sources,sound,sync]) emptyPanel(el);
        cadence.clear();
    }
    function showSync() {
        emptyPanel(sync); cursor=null; timing=null;
        const panel=add(sync,'article','meter');
        add(panel,'h3','','Timing across matched pictures');
        const pts=videoOffsets(result);
        if (!pts.length) {
            add(panel,'p','','A shared picture timeline requires matched frames. Inspect each deck in Cadence or Audio.');
            return;
        }
        const span=Math.max(1,pts.at(-1).elapsed,(tracks[0]?.duration||0)*1000);
        function trend(title,rows,k,color,focus) {
            let bottom=Infinity,top=-Infinity;
            for (const p of rows) if (Number.isFinite(p[k])) {
                bottom=Math.min(bottom,p[k]);
                top=Math.max(top,p[k]);
            }
            const pad=Math.max(5,(top-bottom)*.12);
            return trace(panel,title,color,rows.map(p=>({x:p.time/span,y:p[k],gap:p.gap,pair:p.pair,
                timeLabel:sec(p.time+result.starts.a/1000),offsetLabel:ms(p[k])})),[bottom-pad,top+pad],
                ['A '+sec(result.starts.a/1000),ms(bottom)+' to '+ms(top),sec(result.starts.a/1000+span)],
                fraction=>result.starts.a/1000+fraction*span,k==='video'?seek:null,focus);
        }
        cursor=trend('Video offset · B − A',pts.map(p=>({...p,time:p.elapsed})),'video',ink[0]);
        cursor(position);
        const csv=['deck_a_time_ms,deck_b_time_ms,video_offset_ms,gap_before',
            ...pts.map(p=>[p.a,p.b,p.video,+p.gap].map(field).join(','))];
        key(panel,'Save picture timing ↓',()=>saveRows(csv,'videobench-video-timing.csv'));
        add(panel,'p','caveat','Positive video offset means the picture occurs later in B. Times include the selected starts. Amber bands mark gaps between pairs.');
        const limited=result.seek || result.partial.some(Boolean) || result.metadata?.some(m=>m?.overview);
        const both=!!(tracks[0] && tracks[1]);
        const envelopes=both && tracks.every(track=>track.syncEnvelope.length);
        if (!limited && envelopes && !driftByTracks.has(tracks))
            driftByTracks.set(tracks,estimateDrift(pts,tracks,result.starts));
        const windows=driftByTracks.get(tracks) || [];
        handoffCard(panel,result,pts,both?windows:null,seek);
        if (limited) {
            add(panel,'p','','Audio drift unavailable with a time-sampled or partial preview. Use a complete continuous comparison.');
            return;
        }
        if (!both) {
            add(panel,'p','','Measure both decks in Audio to check relative drift. Use shared, changing sound.');
            key(panel,'Open audio meters',()=>{get('tab-audio').click();get('tab-audio').focus();});
            return;
        }
        if (!envelopes) {
            add(panel,'p','','Audio levels cover the selection. Choose a shorter interval for the high-resolution drift graph.');
            return;
        }
        const good=windows.filter(p=>p.drift!==null);
        if (!good.length) {
            add(panel,'p','','No reliable drift estimate. Fewer than two windows had distinct shared sound and stable picture timing.');
            return;
        }
        const peak=good.reduce((a,b)=>Math.abs(b.drift)>Math.abs(a.drift)?b:a);
        const time=sec(peak.time+result.starts.a/1000);
        const label=peak.drift===0?'No relative change in usable windows':
            'Largest relative change '+ms(peak.drift)+' at A '+time;
        const summary=label+' · '+good.length+' of '+windows.length+' windows usable.';
        const action=key(panel,peak.drift===0?'Inspect first usable window':
            'Inspect pair '+(peak.pair+1)+' near '+time,()=>seek(peak.pair));
        action.id='inspect-drift';
        timing={pair:peak.pair,text:summary,action};
        // The horizontal axis represents windows of audio, not frame indices.
        // Keep missing data blank and mark only the measured window.
        trend('Relative A/V drift · estimate',windows,'drift',ink[1],windows.indexOf(peak));
        stats(panel,[['Usable windows',good.length+' / '+windows.length],['Last change',ms(good.at(-1).drift)],
            ['Largest change',ms(peak.drift)],
            ['Min correlation',good.reduce((low,p)=>Math.min(low,p.r),1).toFixed(2)]]);
        if (result.tones) add(panel,'p','','Demo · B skips one picture at 8 fps. Its sound continues, so it falls 125 ms behind the picture.');
        add(panel,'p','caveat','Positive means B sound moved later relative to picture than at the first accepted window. The estimate compares 400 ms of sound every 250 ms, searching ±300 ms around the picture match. Amber blanks indicate insufficient evidence. Browser playback timing can vary. This cannot establish absolute lip sync.');
        const rows=['deck_a_time_ms,video_offset_ms,rendered_audio_offset_ms,relative_av_drift_ms,correlation',
            ...windows.map(w=>[w.time+result.starts.a/1000,w.video,w.audio,w.drift,w.r].map(field).join(','))];
        key(panel,'Save A/V timing ↓',()=>saveRows(rows,'videobench-av-drift.csv'));
    }
    function show(data) {
        result=data;
        tracks=result.audioTracks ??= [];
        get('instruments').hidden=false;
        for (const el of idle) el.hidden=true;
        cadence.show(result);
        streams(sources,result);
        const grid=add(sound,'div','console-grid');
        for (const [i,side] of sides.entries()) {
            const card=add(grid,'article','meter side-'+i);
            const top=add(card,'div','meter-top');
            const tone=result.tones?.[i];
            const title=tone?'Demo tone · '+tone.frequency+' Hz':'Browser audio';
            add(top,'h3','','Deck '+letter(i)+' · '+title);
            if (tone) {
                const meter=createMeter(tone.sampleRate,tone.samples.length/tone.sampleRate);
                meter.push([tone.samples]);
                tracks[i]={...meter.result(),start:0};
                soundCard(card,tracks[i],i,saveRows);
                continue;
            }
            const file=files[side];
            if (!file || !result.sequences[i].length) {
                add(card,'p','',file?'No preview available.':'Deck '+letter(i)+' is empty.');
                continue;
            }
            const hint=add(card,'p','caveat','Select Measure '+letter(i)+' to scan this video’s soundtrack with the speaker muted.');
            hint.setAttribute('role','status');
            const out=add(card,'div');
            const start=result.starts[side]/1e6;
            const info=result.metadata[i];
            const requested=!info.remote && Number.isFinite(info.analysisDuration) && info.analysisDuration>0
                ? info.analysisDuration : 4;
            const duration=Math.min(requested,info.duration-start);
            function displayTrack(track) {
                hint.textContent=letter(i)+' · '+sec(start*1000)+' to '+sec((start+track.duration)*1000);
                soundCard(out,track,i,saveRows);
            }
            if (tracks[i]) displayTrack(tracks[i]);
            const measure=async(automatic=false)=>{
                if (task) {task.abort();return;}
                // Scanning the next deck must not interrupt a review already playing.
                if (automatic!==true) stop();
                const controller=new AbortController();
                task=controller;
                // Keep the last successful scan and its drift available until
                // a replacement finishes. A cancelled retry must not change a tape.
                const replacing=!!tracks[i];
                for (const b of buttons) b.disabled=b!==button;
                button.textContent='Cancel';
                hint.textContent='Measuring up to '+duration.toFixed(2)+' s…';
                try {
                    let lastSecond=0;
                    const progress=(elapsed,total)=>{
                        if (task===controller && total>4 && Math.floor(elapsed)>lastSecond) {
                            lastSecond=Math.floor(elapsed);
                            hint.textContent='Measuring '+elapsed.toFixed(1)+' / '+total.toFixed(1)+' s…';
                        }
                    };
                    const data=await analyzeAudio(file,{start,duration,signal:controller.signal,progress,
                        context:automatic===true ? audioContext : null});
                    if (task!==controller) return;
                    tracks[i]=data;
                    driftByTracks.delete(tracks);
                    emptyPanel(out);
                    displayTrack(data);
                    showSync();
                    audioChanged?.(automatic===true);
                } catch (err) {
                    if (task===controller) hint.textContent=(controller.signal.aborted?'Scan cancelled.':err.message)
                        +(replacing?' Previous levels kept.':'');
                } finally {
                    if (task===controller) {
                        task=null;
                        for (const b of buttons) b.disabled=false;
                        button.textContent='Measure '+letter(i);
                    }
                }
                return !controller.signal.aborted;
            };
            scans[i]=measure;
            const button=key(top,'Measure '+letter(i),measure);
            button.id='measure-'+side;
            buttons.push(button);
        }
        add(sound,'p','caveat',result.tones
            ? 'Demo tones share the same level changes. The speaker plays these samples at reduced volume. Open A/V sync to see what happens when B skips a picture.'
            : 'Browser playback can shift the edges of the measured interval slightly. Measures up to two rendered channels. Quiet time uses intervals below −60 dBFS. Full-scale counts samples at or above ±1. Measure both tracks for the A/V sync graph.');
        showSync();
    }
    function audioEvidence(data) {
        if (data!==result || data?.audioTracks!==tracks) return;
        const decks=sides.map((side,i)=>{
            const t=tracks[i];
            if (!t || t.start!==data.starts[side]/1e6) return null;
            const {sampleRate,frames,binFrames}=t;
            const channels=t.channels.map(c=>Array.from(c.rms,(r,j)=>[c.min[j],c.max[j],r]));
            return {sampleRate,frames,binFrames,channels};
        });
        if (!decks.some(Boolean)) return;
        const windows=driftByTracks.get(tracks) || [];
        const driftUs=windows.some(w=>w.drift!==null)
            ? windows.map(w=>w.drift===null?null:Math.round(w.drift*1000)) : [];
        return {decks,driftUs};
    }
    const cadenceBay=get('bay-cadence'), syncBay=get('bay-sync');
    cadenceBay.addEventListener('benchactive',()=>{if(gapSample)cadence.gap(...gapSample);else if(result)cadence.update(position);});
    syncBay.addEventListener('benchactive',()=>cursor?.(position));
    return {show,clear,audioEvidence,timingFinding:()=>timing,gap(side,n,all=false){
        gapSample=[side,n];
        if (all || !cadenceBay.hidden) cadence.gap(side,n);
    },prepareAudio,cancelAudio(){task?.abort();releaseAudio();},async measureAll(current,progress) {
        const inputs=scans;
        try {
            if (inputs.some((scan,i)=>scan && !tracks[i])) {
                // An on-load comparison runs outside any activation. Some
                // browsers leave resume() pending indefinitely until a tap.
                prepareAudio();
                const context=audioContext;
                if (context && context.state!=='running') {
                    let timer;
                    try {
                        await Promise.race([audioReady,new Promise(resolve=>{timer=setTimeout(resolve,600);})]);
                    } finally { clearTimeout(timer); }
                    if (!current() || scans!==inputs || context!==audioContext || task) return false;
                    if (context.state!=='running') return 'activation';
                }
            }
            for (const [i,scan] of inputs.entries()) {
                if (!current() || scans!==inputs || task) return false;
                if (!scan || tracks[i]) continue;
                progress(letter(i));
                if (!await scan(true)) return false;
            }
            return current() && scans===inputs;
        } finally {
            if (scans===inputs) releaseAudio();
        }
    },refresh(){
        // Repaint the selected instrument after a recall without changing tabs or focus.
        document.querySelector('.bay:not([hidden])')?.dispatchEvent(new Event('benchactive'));
    },update(i,all=false){
        position=i;gapSample=null;
        if (all || !cadenceBay.hidden) cadence.update(i);
        if (all || !syncBay.hidden) cursor?.(i);
    }};
}
