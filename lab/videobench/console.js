// Instrument bay. No clip names, URLs or measurements leave the page.
import {mountCadence} from './cadence.js?v=console1';
import {analyzeAudio,createMeter} from './audio-meter.js?v=beta7';
import {videoOffsets,estimateDrift} from './sync.js?v=beta7';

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
function trace(host, label, color, rows, limits, axes, jump) {
    const box=add(host,'figure','trace');
    const title=add(box,'figcaption');
    add(title,'b','',label);
    const current=add(title,'span');
    const chart=add(box,'canvas');
    chart.width=1080; chart.height=162;
    chart.setAttribute('role','img');
    chart.setAttribute('aria-label',label+' · '+axes.join(' to '));
    const axis=add(box,'div','axis');
    for (const text of axes) add(axis,'span','',text);
    const ctx=chart.getContext('2d');
    const [low,high]=limits;
    const x=p=>6+p*1068;
    const y=v=>154-146*(Math.min(high,Math.max(low,v))-low)/(high-low);
    ctx.lineWidth=1.5;
    ctx.strokeStyle='#234238';
    ctx.beginPath();
    for (let i=0;i<=10;i++) {ctx.moveTo(x(i/10),8);ctx.lineTo(x(i/10),154);}
    for (let i=0;i<=4;i++) {ctx.moveTo(6,8+i*36.5);ctx.lineTo(1074,8+i*36.5);}
    ctx.stroke();
    ctx.beginPath();ctx.moveTo(6,y(0));ctx.lineTo(1074,y(0));ctx.strokeStyle='#639488';ctx.stroke();
    ctx.strokeStyle=ctx.fillStyle=color;
    ctx.lineWidth=3;
    let prior;
    for (const pt of rows) {
        if (!Number.isFinite(pt.y)) {prior=null;continue;}
        ctx.beginPath();
        if ('min' in pt) {
            ctx.lineWidth=Math.max(2,900/rows.length);
            ctx.moveTo(x(pt.x),y(pt.min));ctx.lineTo(x(pt.x),y(pt.y));
        } else {
            if (prior && !pt.gap) {ctx.moveTo(x(prior.x),y(prior.y));ctx.lineTo(x(pt.x),y(pt.y));}
            ctx.fillRect(x(pt.x)-3,y(pt.y)-3,6,6);
        }
        ctx.stroke();prior=pt;
    }
    if (!jump) return;
    const slider=add(box,'input');
    slider.type='range'; slider.min=0; slider.max=rows.length-1;
    slider.setAttribute('aria-label',label+' sample');
    slider.addEventListener('input',()=>jump(rows[slider.value].pair));
    chart.className='seekable';
    chart.addEventListener('click',event=>{
        const pos=event.offsetX/chart.clientWidth;
        jump(rows.reduce((p,q)=>Math.abs(q.x-pos)<Math.abs(p.x-pos)?q:p).pair);
    });
    return index=>{
        const point=rows[index];
        if (!point) return;
        current.textContent=point.label;
        slider.value=index;
        slider.setAttribute('aria-valuetext',point.label);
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
        items.push(['Preview',width+' × '+height],['Sample count',seq.length],
            ['First picture',sec(seq[0].timeUs/1000)],['Last picture',sec(seq.at(-1).timeUs/1000)],
            ['Observed rate',rate+' Hz'],['Capture',info?.overview?'Overview':result.seek?'Time sampling':info?.decoded?'Mac decoder':info?.avc?'AVC decoder preview':'Presentation'],
            ...(info?.decoded ? [['Mac decoded frames',info.decoded]] : info?.avc ? [['AVC decoded frames',info.retained]] : [
                ['Browser frames',info?.presented??'—'],['Browser drops',info?.dropped??'—'],
                ['Callback counter gaps',info?.callbackMisses??'—']]),
            ['Paired',result.pairs.length || '—'],['Capture gaps',result.skipped[i]?'Possible':'None reported']);
        stats(card,items);
        const deltas=seq.slice(1).map((s,k)=>(s.timeUs-seq[k].timeUs)/1000);
        const peak=deltas.reduce((high,v)=>Math.max(high,v),1);
        trace(card,'Sample intervals · ms',ink[i],deltas.map((v,k)=>({x:k/Math.max(1,deltas.length-1),y:v})),
            [0,peak*1.05],['#2','Max '+peak.toFixed(1)+' ms','#'+seq.length]);
    }
    add(host,'p','caveat','File average includes all tracks. Browser totals can include repeat displays. Callback gaps count missing presentation numbers. A final picture can go missing without a counter gap. Verify suspected losses with a native decode. See Signals for timing and color metadata.');
}

function soundCard(host, track, index, saveRows) {
    const {channels,channelCount,peakDb,rmsDb,hotSamples,silencePct,correlation,sampleRate,duration,start}=track;
    stats(host,[['Sample peak',db(peakDb)],['RMS',db(rmsDb)],['Render rate',sampleRate+' Hz'],
        ['Channels',channelCount],['Quiet time',silencePct.toFixed(1)+'%'],['At full scale',hotSamples],
        ['L/R correlation',correlation===null?'—':correlation.toFixed(3)],['Measured',sec(duration*1000)]]);
    const csv=['channel,bin_start_s,bin_end_s,min,max,rms_linear'];
    const axes=[sec(start*1000),'Time',sec((start+duration)*1000)];
    for (const [k,c] of channels.entries()) {
        const name=channelCount===1?'Mono':k?'Right':'Left';
        const width=track.binFrames;
        const at=i=>start+Math.min(i*width/sampleRate,duration);
        const rows=Array.from(c.rms,(v,i)=>{
            csv.push([k+1,at(i),at(i+1),c.min[i],c.max[i],v].map(field).join(','));
            return {x:(i+.5)/c.rms.length,min:c.min[i],y:c.max[i]};
        });
        trace(host,name+' · peak '+db(c.peakDb),ink[index],rows,[-1,1],axes);
        trace(host,name+' · RMS '+db(c.rmsDb),ink[index],Array.from(c.rms,(v,i)=>({
            x:(i+.5)/c.rms.length,y:20*Math.log10(Math.max(.0001,v))
        })),[-80,0],['−80 dBFS floor','Time','0 dBFS ceiling']);
    }
    key(host,'Save '+letter(index)+' levels ↓',()=>saveRows(csv,'videobench-audio-'+sides[index]+'.csv'));
}

export function mountConsole({files,seek,stop,saveRows}) {
    const cadence=mountCadence(get('cadence-panel'),{seek,stop,saveRows});
    selectBay();
    const sources=get('streams-panel'), sound=get('audio-panel'), sync=get('sync-panel');
    const idle=document.querySelectorAll('.bay .idle');
    let task,tracks=[],buttons=[],cursor,result,position=0;
    function clear() {
        task?.abort(); task=null;
        get('instruments').hidden=true;
        tracks=[]; buttons=[]; cursor=null; result=null; position=0;
        for (const el of idle) el.hidden=false;
        for (const el of [sources,sound,sync]) el.replaceChildren();
        cadence.clear();
    }
    function showSync() {
        sync.replaceChildren(); cursor=null;
        const panel=add(sync,'article','meter');
        add(panel,'h3','','Timing across matched pictures');
        const pts=videoOffsets(result);
        if (!pts.length) {
            add(panel,'p','','A shared picture timeline requires matched frames. Inspect each deck in Cadence or Audio.');
            return;
        }
        const span=Math.max(1,pts.at(-1).elapsed);
        function trend(title,rows,k,color) {
            let bottom=Infinity,top=-Infinity;
            for (const p of rows) if (Number.isFinite(p[k])) {
                bottom=Math.min(bottom,p[k]);
                top=Math.max(top,p[k]);
            }
            const pad=Math.max(5,(top-bottom)*.12);
            return trace(panel,title,color,rows.map(p=>({x:p.time/span,y:p[k],gap:p.gap,pair:p.pair,
                label:'A '+sec(p.time+result.starts.a/1000)+' · '+ms(p[k])})),[bottom-pad,top+pad],
                ['A '+sec(result.starts.a/1000),ms(bottom)+' to '+ms(top),sec(pts.at(-1).a)],k==='video'?seek:null);
        }
        cursor=trend('Video offset · B − A',pts.map(p=>({...p,time:p.elapsed})),'video',ink[0]);
        cursor(position);
        const csv=['deck_a_time_ms,deck_b_time_ms,video_offset_ms,gap_before',
            ...pts.map(p=>[p.a,p.b,p.video,+p.gap].map(field).join(','))];
        key(panel,'Save picture timing ↓',()=>saveRows(csv,'videobench-video-timing.csv'));
        add(panel,'p','caveat','Positive video offset means the picture occurs later in B. Times include the selected starts. Breaks mark gaps between pairs.');
        if (result.seek || result.partial.some(Boolean) || result.metadata?.some(m=>m?.overview)) {
            add(panel,'p','','Audio drift unavailable with a time-sampled or partial preview. Use a complete continuous comparison.');
            return;
        }
        if (!tracks[0] || !tracks[1]) {
            add(panel,'p','','Measure both decks in Audio to check relative drift. Use shared, changing sound.');
            key(panel,'Open audio meters',()=>{get('tab-audio').click();get('tab-audio').focus();});
            return;
        }
        if (tracks.some(track=>!track.syncEnvelope.length)) {
            add(panel,'p','','Audio levels cover the selection. Choose a shorter interval for the high-resolution drift graph.');
            return;
        }
        const windows=estimateDrift(pts,tracks,result.starts);
        const good=windows.filter(p=>p.drift!==null);
        if (!good.length) {
            add(panel,'p','','No reliable drift estimate. Fewer than two windows had distinct shared sound and stable picture timing.');
            return;
        }
        trend('Relative A/V drift · estimate',windows,'drift',ink[1]);
        stats(panel,[['Usable windows',good.length+' / '+windows.length],['Last change',ms(good.at(-1).drift)],
            ['Largest change',ms(good.reduce((a,b)=>Math.abs(a.drift)>Math.abs(b.drift)?a:b).drift)],
            ['Min correlation',good.reduce((low,p)=>Math.min(low,p.r),1).toFixed(2)]]);
        if (result.tones) add(panel,'p','','Demo · B skips one picture at 8 fps. Its sound continues, so it falls 125 ms behind the picture.');
        add(panel,'p','caveat','Positive means B sound moved later relative to picture than at the first accepted window. The estimate compares 400 ms of sound every 250 ms, searching ±300 ms around the picture match. Blanks indicate insufficient evidence. Browser playback timing can vary. This cannot establish absolute lip sync.');
        const rows=['deck_a_time_ms,video_offset_ms,rendered_audio_offset_ms,relative_av_drift_ms,correlation',
            ...windows.map(w=>[w.time+result.starts.a/1000,w.video,w.audio,w.drift,w.r].map(field).join(','))];
        key(panel,'Save A/V timing ↓',()=>saveRows(rows,'videobench-av-drift.csv'));
    }
    function show(data) {
        result=data;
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
            const button=key(top,'Measure '+letter(i),async()=>{
                if (task) {task.abort();return;}
                stop();
                const controller=new AbortController();
                task=controller;
                tracks[i]=null;
                showSync();
                for (const b of buttons) b.disabled=b!==button;
                button.textContent='Cancel';
                out.replaceChildren();
                hint.textContent='Measuring up to '+duration.toFixed(2)+' s…';
                try {
                    let lastSecond=0;
                    const progress=(elapsed,total)=>{
                        if (task===controller && total>4 && Math.floor(elapsed)>lastSecond) {
                            lastSecond=Math.floor(elapsed);
                            hint.textContent='Measuring '+elapsed.toFixed(1)+' / '+total.toFixed(1)+' s…';
                        }
                    };
                    const data=await analyzeAudio(file,{start,duration,signal:controller.signal,progress});
                    if (task!==controller) return;
                    tracks[i]=data;
                    hint.textContent=letter(i)+' · '+sec(start*1000)+' to '+sec((start+data.duration)*1000);
                    soundCard(out,tracks[i],i,saveRows);
                    showSync();
                } catch (err) {
                    if (task===controller) hint.textContent=controller.signal.aborted?'Scan cancelled.':err.message;
                } finally {
                    if (task===controller) {
                        task=null;
                        for (const b of buttons) b.disabled=false;
                        button.textContent='Measure '+letter(i);
                    }
                }
            });
            button.id='measure-'+side;
            buttons.push(button);
        }
        add(sound,'p','caveat',result.tones
            ? 'Demo tones share the same level changes. The speaker plays these samples at reduced volume. Open A/V sync to see what happens when B skips a picture.'
            : 'Measures up to two rendered channels. Quiet time uses intervals below −60 dBFS. Full-scale counts samples at or above ±1. Measure both tracks for the A/V sync graph.');
        showSync();
    }
    const cadenceBay=get('bay-cadence'), syncBay=get('bay-sync');
    cadenceBay.addEventListener('benchactive',()=>{if(result)cadence.update(position);});
    syncBay.addEventListener('benchactive',()=>cursor?.(position));
    return {show,clear,update(i){
        position=i;
        if (!cadenceBay.hidden) cadence.update(i);
        if (!syncBay.hidden) cursor?.(i);
    }};
}
