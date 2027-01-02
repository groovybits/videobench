// Instrument bay. No clip names, URLs or measurements leave the page.
import {mountCadence,readout} from './cadence.js?v=studio079';
export {readout};
import {analyzeAudio,createMeter,measurePackets,trackLevels} from './audio-meter.js?v=studio182';
import {videoOffsets,estimateDrift,rehearseHandoff} from './sync.js?v=studio187';

const get = id => document.getElementById(id);
const ink = ['#87e6cc','#ffb787'];
const sides = ['a','b'];
const letter = i => i ? 'B' : 'A';
const ms = n => Number.isFinite(n) ? (n>0?'+':'') + n.toFixed(1)+' ms' : '—';
const sec = n => (n/1000).toFixed(3)+' s';
const db = n => (Number.isFinite(n) ? n.toFixed(1) : '−∞')+' dBFS';
const field = n => Number.isFinite(n) ? Number(n.toFixed(6)) : '';

// The visible time, the graph action and the report use the same window.
export function driftReadout(driftMs,timeMs,usable,total) {
    const time=sec(timeMs);
    const label=driftMs===0?'No relative change in usable windows':
        'Largest relative change '+ms(driftMs)+' at A '+time;
    return {time,text:label+' · '+usable+' of '+total+' windows usable.',
        reading:{driftMs,timeMs,usable,total}};
}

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
        // The player opens Test Tapes. Older bookmarks for reports go to Tools.
        if (hash === '#test-tapes' || hash === '#signals') return;
        // Preserve bookmarked links from the earlier combined page.
        const legacy = /^#(?:bay-|tab-)?(quality|measurements|signals|filters|setup|settings|limits-details|method)(?:-panel)?$/.exec(hash);
        if (legacy) {
            const key=legacy[1]==='signals'?'measurements':legacy[1];
            const id=['quality','measurements','filters'].includes(key)?key+'-panel':key==='settings'?'setup':key;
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
    for (const {target} of entries) traces.get(target)?.render();
});
function emptyPanel(panel) {
    for (const chart of panel.querySelectorAll('.trace canvas')) {
        traceSizes.unobserve(chart);
        traces.delete(chart);
    }
    panel.replaceChildren();
}

function trace(host, label, color, rows, limits, axes, clock, source, name, jump, focus) {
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
    const {side,seekTime}=source;
    const startUs=Math.round(clock(0)*1000), endUs=Math.round(clock(1)*1000);
    const interval=wave || rms ? {startUs,endUs} : undefined;
    const seekable=!!seekTime && endUs>startUs;
    Object.assign(chart.dataset,{side,startUs,endUs});
    chart.setAttribute('role',seekable?'slider':'img');
    chart.setAttribute('aria-label','Deck '+letter(side)+' · '+label+' · '+axes.join(' · ')+' · '+unit+
        ' · '+missing+(missing===1?' missing estimate':' missing estimates')+
        ' · '+gaps+(gaps===1?' gap':' gaps'));
    const pen=chart.getContext('2d'), ctx=base.getContext('2d');
    let width,height,left,right,top,bottom,scale,hover,selected,playhead;
    if (Number.isInteger(focus) && available(rows[focus])) {
        selected=rows[focus];
        current.textContent='Peak · A '+selected.timeLabel+' · '+selected.offsetLabel;
        chart.setAttribute('aria-label',chart.getAttribute('aria-label')+' · Marked window '+current.textContent);
    }
    const x=p=>left+p*(right-left);
    const y=v=>bottom-(bottom-top)*(Math.min(high,Math.max(low,v))-low)/(high-low);
    function paint() {
        if (!width) return;
        pen.drawImage(base,0,0,width,height);
        // A playhead marks the actual displayed picture. A hovered audio bin
        // or marked drift estimate can be well away from that timestamp.
        if (playhead!=null) {
            const u=x(playhead);
            pen.fillStyle='#fff1a6';
            pen.fillRect(u-1,top,2,bottom-top);
            pen.beginPath(); pen.moveTo(u-4,1); pen.lineTo(u+4,1); pen.lineTo(u,top+1);
            pen.fill();
        }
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
        chart.dataset.left=left/width;
        chart.dataset.right=right/width;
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
    function fraction(event) {
        const rect=chart.getBoundingClientRect();
        const u=(event.clientX-rect.left)*width/rect.width;
        return Math.min(1,Math.max(0,(u-left)/(right-left)));
    }
    function nearest(pos) {
        let lo=0,hi=rows.length-1;
        while (lo<hi) {
            const mid=(lo+hi)>>1;
            if (rows[mid].x<pos) lo=mid+1;
            else hi=mid;
        }
        return rows[lo && pos-rows[lo-1].x<rows[lo].x-pos?lo-1:lo];
    }
    chart.className='seekable';
    const probe=e=>{if (width) {hover=nearest(fraction(e));paint();}};
    const leave=()=>{hover=null;paint();};
    chart.addEventListener('pointermove',probe);
    chart.addEventListener('pointerdown',probe);
    chart.addEventListener('pointercancel',leave);
    chart.addEventListener('pointerleave',leave);
    if (seekable) {
        chart.tabIndex=0;
        chart.style.touchAction='pan-y pinch-zoom';
        chart.setAttribute('aria-valuemin',startUs);
        chart.setAttribute('aria-valuemax',endUs);
        const scrub=e=>{if (width) seekTime(side,Math.round(clock(fraction(e))*1000),undefined,interval);};
        chart.addEventListener('pointerdown',e=>{
            if (!e.isPrimary || e.button!==0) return;
            chart.setPointerCapture(e.pointerId);
            if (e.pointerType!=='touch') scrub(e);
        });
        chart.addEventListener('pointermove',e=>{
            if (chart.hasPointerCapture(e.pointerId)) scrub(e);
        });
        chart.addEventListener('pointerup',e=>{
            if (e.pointerType==='touch' && chart.hasPointerCapture(e.pointerId)) scrub(e);
        });
        chart.addEventListener('keydown',e=>{
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const step={ArrowLeft:-1,ArrowRight:1,ArrowDown:-1,ArrowUp:1}[e.key];
            let time;
            if (e.key==='Home') time=startUs;
            else if (e.key==='End') time=endUs;
            else if (step) {
                // Step through pictures, not audio bins or drift windows.
                const index=source.index;
                time=index==null ? (step>0?startUs:endUs) : source.sequence[index+step]?.timeUs;
            } else return;
            e.preventDefault();
            if (Number.isFinite(time)) seekTime(side,Math.max(startUs,Math.min(endUs,time)),undefined,interval);
        });
    } else if (jump) {
        chart.addEventListener('click',e=>{if (width) jump(nearest(fraction(e)).pair);});
    }
    let moveSlider;
    if (jump) {
        const widthFor = key => rows.reduce((w,row)=>Math.max(w,row[key].length),0);
        const timeWidth=widthFor('timeLabel'), offsetWidth=widthFor('offsetLabel');
        const slider=add(box,'input');
        slider.type='range'; slider.min=0; slider.max=rows.length-1;
        slider.setAttribute('aria-label',label+' sample');
        slider.addEventListener('input',()=>jump(rows[slider.value].pair));
        moveSlider=()=>{
            selected=rows[source.pair];
            if (selected) {
                readout(current,'A ',[selected.timeLabel,timeWidth],' · ',[selected.offsetLabel,offsetWidth]);
                slider.value=source.pair;
            } else current.textContent='Unpaired picture · no offset';
            slider.setAttribute('aria-valuetext',current.textContent);
        };
    }
    function move() {
        const us=source.sequence[source.index]?.timeUs;
        if (Number.isFinite(us)) chart.dataset.timeUs=us;
        else delete chart.dataset.timeUs;
        playhead=us>=startUs && us<=endUs && endUs>startUs ? (us-startUs)/(endUs-startUs) : null;
        if (seekable) {
            chart.setAttribute('aria-valuenow',Number.isFinite(us)?Math.max(startUs,Math.min(endUs,us)):startUs);
            chart.setAttribute('aria-valuetext',Number.isFinite(us)?sec(us/1000):'No picture on this deck');
        }
        moveSlider?.();
        paint();
    }
    // Build a fresh snapshot only when the expanded graph view requests it.
    function series() {
        const points=rows.map((p,i)=>{
            const point={timeUs:Math.round(clock(p.x)*1000),value:available(p)?p.y:null};
            if (Number.isFinite(p.min)) point.min=p.min;
            if (p.gap || (i && !available(rows[i-1]))) point.gap=true;
            return point;
        });
        return {name,side,unit,points,waveform:wave,interval};
    }
    traces.set(chart,{render,move,series});
    traceSizes.observe(chart);
    move();
    return box;
}

// Compare whole inputs, independent of the preview span or encoder target.
// A track's sample clock can differ from the movie clock. Use its own time
// for the table and byte share for the stacked file bars.
function streamRates(host, result, files, signal, report, av1Deliveries) {
    const format=n=>n>=1e6?(n/1e6).toFixed(2)+' Mb/s':n>=1000?(n/1000).toFixed(1)+' kb/s':Math.round(n)+' b/s';
    const change=(a,b)=>{
        if (!(a>0) || !(b>0)) return '—';
        const d=(b/a-1)*100;
        return Math.abs(d)<.05?'≈ 0%':(d>0?'+':'−')+Math.abs(d).toFixed(1)+'%';
    };
    const decks=sides.map((key,i)=>{
        const m=result.metadata?.[i],file=files[key];
        if (!m || !result.sequences[i]?.length || !(m.duration>0 && Number.isFinite(m.duration)) ||
            !Number.isSafeInteger(m.bytes) || m.bytes<=0) return null;
        return {file:file instanceof Blob && file.size===m.bytes?file:null,bytes:m.bytes,
            bps:8*m.bytes/m.duration,excerpt:m.remote,transport:m.ts || m.mime==='video/mp2t'};
    });
    if (!decks.some(Boolean)) return;
    const [a,b]=decks, peak=Math.max(...decks.map(d=>d?.bps || 0));
    const previews=decks.flatMap((d,i)=>av1Deliveries?.has(d?.file)?[letter(i)]:[]);
    const title=previews.length?'Playback bitrate ('+previews.join(', ')+' · H.264 preview)':decks.some(d=>d?.excerpt)?'Input bitrate':decks.some(d=>d?.transport)?'Recording bitrate':'File bitrate';
    const pair=decks.map((d,i)=>d && letter(i)+' '+format(d.bps)).filter(Boolean).join(' · ');
    const delta=change(a?.bps,b?.bps);
    report?.(title+' · '+pair+(a && b?' · B vs A '+delta:''));
    const box=add(host,'section','rate-monitor');
    box.id='file-rates';
    const header=add(box,'header','rate-head');
    add(header,'h3','',title);
    if (a && b) add(header,'strong','rate-change','B vs A '+delta);
    const bars=decks.map((d,i)=>{
        if (!d) return null;
        const line=add(box,'div','rate-scale');
        line.dataset.side=sides[i];
        add(line,'b','',letter(i));
        const track=add(line,'div','rate-rail');
        track.setAttribute('aria-hidden','true');
        const bar=add(track,'div','rate-mix');
        bar.style.width=100*d.bps/peak+'%';
        add(line,'strong','',format(d.bps));
        return bar;
    });
    const help=add(box,'p','rate-note','Average over each complete input, including container bytes.');
    if (decks.some(d=>d?.excerpt)) help.textContent='Rates for loaded excerpts cover only their downloaded data.';
    if (decks.some(d=>d?.transport)) {
        help.textContent='Average for the selected recording. See MPEG-TS for original packet and PID rates.';
    }
    if (previews.length) help.textContent+=' '+previews.join(', ')+' rates and differences use the H.264 preview. See Stream info for the AV1 original.';
    const panel=add(box,'div','rate-tracks');
    panel.textContent='Reading track sizes…';
    const names={video:'Video',audio:'Audio',text:'Text',other:'Other'};
    function show(layers) {
        if (signal.aborted || !box.isConnected) return;
        panel.replaceChildren();
        const rows=new Map();
        const segment=layers.some(group=>group[0]?.basis==='segment');
        const mixed=segment && layers.some(group=>group.length && group[0].basis!=='segment');
        layers.forEach((tracks,i)=>{
            const deck=decks[i];
            if (!deck || !tracks.length) return;
            const sum=tracks.reduce((n,t)=>n+t.bytes,0);
            if (!Number.isSafeInteger(sum) || sum<=0 || sum>deck.bytes) return;
            const numbers={};
            const mix=bars[i];
            mix.classList.add('measured');
            for (const t of tracks) {
                const n=numbers[t.kind]=(numbers[t.kind] || 0)+1;
                const key=names[t.kind]+' '+n;
                if (!rows.has(key)) rows.set(key,[null,null]);
                // Use a common basis for mixed containers, including short audio tracks.
                rows.get(key)[i]=mixed?{...t,bps:deck.bps*t.bytes/deck.bytes}:t;
                const part=add(mix,'i','rate-layer');
                part.dataset.layer=t.kind;
                part.style.width=100*t.bytes/deck.bytes+'%';
            }
        });
        if (rows.size) {
            const table=add(panel,'table','rate-table');
            table.setAttribute('aria-label','Average track bitrates, grouped by type and order');
            const head=add(add(table,'thead'),'tr');
            for (const name of ['Layer','A','B','B vs A']) add(head,'th','',name).scope='col';
            const body=add(table,'tbody');
            const order=Object.keys(names);
            for (const [name,items] of [...rows].sort(([,x],[,y])=>
                order.indexOf((x[0]||x[1]).kind)-order.indexOf((y[0]||y[1]).kind))) {
                const row=add(body,'tr');
                const label=add(row,'th','rate-key',name);
                label.scope='row';
                label.dataset.layer=(items[0]||items[1]).kind;
                for (const t of items) {
                    const cell=add(row,'td','',t?format(t.bps):'—');
                    if (t) add(cell,'small','',t.codec+' · #'+t.track);
                }
                add(row,'td','',change(items[0]?.bps,items[1]?.bps));
            }
            const basis=mixed?'Track rates use each file’s full playback time.':
                segment?'Packet bytes are averaged over each complete segment, including time with no audio.':
                'Track averages use each track’s duration.';
            add(panel,'p','rate-note','Bars show file size per second by layer. Gray covers other bytes. '+basis+' Rows follow track order within each type.');
        }
        const skipped=decks.map((d,i)=>d?.file && !d.transport && !layers[i].length &&
            (/\.(webm|mkv)$/i.test(d.file.name || '') || /webm|matroska/i.test(d.file.type))?letter(i):'').filter(Boolean);
        if (skipped.length) {
            add(panel,'p','rate-note',skipped.join(' and ')+' · No measured tracks. Use a complete WebM or Matroska file up to 64 MiB with a duration and one packet per block.');
        } else if (!rows.size) {
            add(panel,'p','rate-note','Measured track rates need a complete MP4 or MOV sample table or a supported WebM or Matroska recording.');
        }
    }
    Promise.all(decks.map(d=>d?.file && !d.transport?
        trackBitrates(d.file,signal).catch(()=>[]):[])).then(show);
}

// Keep all charts mounted. A concealed trace still follows the cursor and
// remains available in the expanded graph viewer and exports.
function sections(host, name, labels, choices, onSelect) {
    const row=add(host,'div','analysis-sections');
    host.prepend(row);
    row.setAttribute('role','group');
    row.setAttribute('aria-label',name);
    let current=choices.get(name);
    if (!labels.includes(current)) current=labels[0];
    const buttons=labels.map(label=>{
        const button=add(row,'button','',label);
        button.type='button';
        button.addEventListener('click',()=>select(label));
        return button;
    });
    function select(label) {
        if (!labels.includes(label)) return;
        current=label;
        choices.set(name,label);
        refresh();
        onSelect?.(label);
    }
    function refresh() {
        buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(labels[i]===current)));
        for (const node of host.querySelectorAll('[data-analysis-view]'))
            node.hidden=!node.dataset.analysisView.split(' ').includes(current);
    }
    row.addEventListener('keydown',event=>{
        const i=buttons.indexOf(event.target);
        const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
        if (i<0 || !step) return;
        event.preventDefault();
        const next=buttons[(i+step+buttons.length)%buttons.length];
        next.focus();
        next.click();
    });
    refresh();
    return {row,refresh,select};
}

// A sample contributes its payload once, in its presentation-start bucket.
// Use only covered time for a track, even across short first and last bins.
export function rollingRates({startUs,endUs,stepUs,bytes}) {
    const values=new Float64Array(bytes.length);
    const windowBins=1000000/stepUs;
    let sum=0;
    for(let i=0;i<bytes.length;i++) {
        sum+=bytes[i]-(i>=windowBins?bytes[i-windowBins]:0);
        const start=Math.max(startUs,(i+1-windowBins)*stepUs), end=Math.min(endUs,(i+1)*stepUs);
        values[i]=end>startUs && i*stepUs<endUs && end>start?sum*8e6/(end-start):NaN;
    }
    return values;
}

// Keep the tape clock separate from the playhead until source playback or
// an indexed preview gives us an actual relationship between the two.
function mountStreamMonitor(deckFormat,seek) {
    const host=document.createElement('section');
    host.id='stream-monitor';
    host.setAttribute('aria-label','Stream histories');
    const bays=['streams','audio','picture'].map(id=>get('bay-'+id));
    const states=new Map();
    const stamp=us=>(us/1e6).toFixed(2)+' s';
    const rate=n=>!Number.isFinite(n)?'—':n>=1e6?(n/1e6).toFixed(2)+' Mb/s':(n/1000).toFixed(1)+' kb/s';
    const kinds={audio:'Audio',video:'Video',text:'Text',other:'Data'};
    const codecs={avc1:'H.264',avc3:'H.264',hvc1:'HEVC',hev1:'HEVC',av01:'AV1',
        alac:'ALAC',mp4a:'MP4A',sowt:'PCM',twos:'PCM',lpcm:'PCM'};
    let mode;
    const cards=sides.map(side=>{
        const card=add(host,'article','sm-card');
        card.dataset.deck=side;
        card.hidden=true;
        return card;
    });
    const note=add(host,'p','sm-note');
    const auto=get('auto-audio');
    function prepare(t) {
        const values=rollingRates(t.history);
        return {...t,values,max:values.reduce((m,v)=>Number.isFinite(v)?Math.max(m,v):m,1)};
    }
    function allTracks(tracks,span) {
        if (tracks.length<2 || !tracks.every(t=>t.history)) return;
        const stepUs=tracks[0].history.stepUs;
        const bytes=new Float64Array(Math.ceil(span/stepUs));
        for (const {history} of tracks) history.bytes.forEach((n,i)=>{bytes[i]+=n;});
        return prepare({kind:'total',track:'all',history:{startUs:0,endUs:span,stepUs,bytes}});
    }
    function trackLabel(t) {
        return t.kind==='total'?'All tracks · Payload':(kinds[t.kind] || 'Track')+' '+t.track+' · '+(codecs[t.codec]||t.codec);
    }
    function info(s) {
        const deck=s.deck;
        const rows=new Map(deck.rows);
        const description=[rows.get('Format'),rows.get('Display size'),deck.meters[1][1]].filter(Boolean);
        s.facts.textContent=description.join(' · ');
        s.overall.textContent=rows.get('File average')?'Avg '+rows.get('File average'):
            rows.get('Multiplex')?'Multiplex '+rows.get('Multiplex'):rows.get('Size');
        s.overall.title=rows.get('File average')?'File average including overhead':rows.get('Multiplex')?'Multiplex rate':'File size';
    }
    function plot(row,kind,label) {
        const box=add(row,'div','sm-plot '+kind);
        const canvas=add(box,'canvas');
        canvas.width=960; canvas.height=72;
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label',label);
        return canvas.getContext('2d');
    }
    function draw(ctx,lo,hi,step,values,peak,minima) {
        const {width,height}=ctx.canvas;
        ctx.clearRect(0,0,width,height);
        const x=width*step/(hi-lo);
        const color=ctx.canvas.closest('.sm-card').dataset.deck==='a'?'#7ae2cb':'#ffb47d';
        if (minima) ctx.fillStyle='#d3e6ef';
        else {
            const gradient=ctx.createLinearGradient(0,0,0,height);
            gradient.addColorStop(0,color+'d0');
            gradient.addColorStop(1,color+'36');
            ctx.fillStyle=gradient;
        }
        const first=Math.max(0,Math.floor(lo/step)), end=Math.min(Math.ceil(hi/step),values.length);
        for(let i=first;i<end;i++) {
            const n=values[i];
            if (!Number.isFinite(n)) continue;
            const from=Math.round((i-lo/step)*x);
            const to=Math.round((i+1-lo/step)*x);
            if (minima) {
                ctx.fillRect(from,36-34*n,Math.max(1,to-from),Math.max(1.5,34*(n-minima[i])));
            } else {
                const h=Math.max(2,64*n/peak);
                ctx.fillRect(from,70-h,Math.max(1,to-from),h);
                const fill=ctx.fillStyle;
                ctx.fillStyle=color;
                ctx.fillRect(from,70-h,Math.max(1,to-from),3);
                ctx.fillStyle=fill;
            }
        }
    }
    function labelTime(s) {
        s.slider.setAttribute('aria-valuetext','Deck '+letter(s.index)+', '+s.state.textContent+' '+s.clock.textContent);
    }
    function refresh(s,force=false) {
        if (!s.slider || s.card.hidden || !s.card.isConnected || (!force && host.closest('[hidden]'))) return;
        const t=Math.min(s.span,Math.max(0,s.time));
        if (!force && t===s.drawn) return;
        s.drawn=t;
        // Page long files in overlapping 30-second views. A paused cursor
        // can always inspect a specific bucket using the keyboard.
        const width=Math.min(30e6,s.span);
        const lo=Number.isFinite(s.lo) && t>=s.lo && t<s.lo+width ? s.lo :
            Math.max(0,Math.min(Math.floor(t/15e6)*15e6,s.span-width));
        const hi=lo+width;
        const repaint=force || lo!==s.lo;
        s.lo=lo;
        if (repaint) {
            s.begin.textContent=stamp(0);
            s.end.textContent=stamp(s.span);
            s.window.textContent=stamp(lo)+' – '+stamp(hi)+' · 30 s view';
        }
        s.slider.value=t;
        s.clock.textContent=stamp(t);
        labelTime(s);
        s.card.style.setProperty('--sm-position',(t-lo)*100/width+'%');
        for(const row of s.rows) {
            const {history:h}=row;
            const index=Math.floor(Math.max(h.startUs,Math.min(t-1,h.endUs-1))/h.stepUs);
            const active=t>=h.startUs && (t<h.endUs || t===s.span && t===h.endUs);
            row.now.textContent=active?rate(row.values[index]):'—';
            if (repaint) draw(row.graph,lo,hi,h.stepUs,row.values,row.max);
            for (const {ch,levels,peak,rms,wave,envelope,reading} of row.audio) {
                const j=Math.floor(Math.max(levels.startUs,Math.min(t-1,levels.endUs-1))/levels.stepUs);
                const inRange=t>=levels.startUs && (t<levels.endUs || t===s.span && t===levels.endUs);
                if (repaint) {
                    const origin=envelope.stepUs*envelope.offset;
                    draw(wave,lo-origin,hi-origin,envelope.stepUs,envelope.max,1,envelope.min);
                }
                // Only real, all-zero samples establish silence. No reading
                // inside the track is different from being outside its span.
                const silent=ch.min[j]===0 && ch.max[j]===0 && ch.peak[j]===-Infinity && ch.rms[j]===-Infinity;
                const text=!inRange?'No audio here':silent?'Measured silence':
                    Number.isFinite(ch.peak[j]) && Number.isFinite(ch.rms[j])?'Audio present':'Unavailable';
                if (reading.textContent!==text) reading.textContent=text;
                for(const [meter,value] of [[peak,ch.peak[j]],[rms,ch.rms[j]]]) {
                    meter.textContent=inRange && (silent || Number.isFinite(value))?db(value):'—';
                    meter.style.setProperty('--sm-level',(inRange && Number.isFinite(value)?Math.min(100,Math.max(0,100+value*100/60)):0)+'%');
                }
            }
        }
    }
    function setTime(i,us) {
        const s=states.get(sides[i]);
        if (!s || !Number.isFinite(us)) return;
        // Keep just the most recent source clock while the operator inspects
        // an earlier reading. A chart gesture is not a playback tick.
        s.sourceUs=us;
        if (!s.held) {
            s.time=us;
            refresh(s);
        }
    }
    function render(s) {
        const {deck,card,side,index}=s;
        const list=s.tracks.filter(t=>!mode || mode==='all' || t.kind===mode);
        if (mode==='all' && s.total) list.unshift(s.total);
        card.hidden=!!mode && mode!=='all' && !list.length && !s.pending;
        if (card.hidden) return;
        card.onclick=null;
        card.replaceChildren();
        const title=key(card,'',()=>deck.button.click());
        title.classList.add('sm-title');
        add(title,'b','',letter(index));
        s.facts=add(title,'span');
        s.overall=add(title,'strong');
        add(title,'span','','↗');
        info(s);
        title.setAttribute('aria-label','Open deck '+letter(index)+' stream info');
        if (deck.ts) {
            const link=key(card,'Open MPEG-TS · Bitrates',()=>{
                get('tab-ts').click();
                const select=get('ts-side-'+side);
                if (select && !select.disabled && !select.closest('[hidden]')) select.click();
                get('ts-tab-rates').click();
            });
            link.classList.add('sm-transport');
            return;
        }
        if (deck.button.classList.contains('av1-preview')) add(card,'p','sm-note','H.264 playback preview · Open stream info for the AV1 original.');
        if (!list.length) {
            add(card,'p','sm-note',s.pending?'Reading stream headers…':'No timed tracks. Open stream info for available file details.');
            return;
        }
        s.rows=[];s.slider=null;
        const timed=list.filter(t=>t.history);
        if (timed.length) {
            const controls=add(card,'div','sm-controls');
            const clock=add(controls,'div','sm-at');
            clock.id='sm-time-'+side;
            s.state=add(clock,'span');
            s.clock=add(clock,'span','sm-clock');
            const hold=key(controls,'',()=>{
                s.held=!s.held;
                updateMode();
                if (!s.held && Number.isFinite(s.sourceUs)) {
                    s.time=s.sourceUs;
                    refresh(s);
                }
            });
            hold.classList.add('sm-hold');
            function updateMode() {
                controls.classList.toggle('sm-held',!!s.held);
                s.state.textContent=s.held?'Held':'Following';
                if (s.slider) labelTime(s);
                hold.textContent=s.held?'Follow playback':'Hold cursor';
                hold.setAttribute('aria-label',hold.textContent+' for deck '+letter(index));
                hold.title=s.held?'Return to the latest playback time':'Inspect this deck’s chart without moving playback';
            }
            updateMode();
            const scrub=add(card,'div','sm-scrub');
            s.begin=add(scrub,'span');
            s.slider=add(scrub,'input');
            s.slider.type='range';
            s.slider.min=0;
            s.slider.max=s.span;
            s.slider.step='1000';
            s.slider.setAttribute('aria-label','Deck '+letter(index)+' stream time');
            // Also expose the visible clock to clients that read the raw range value.
            s.slider.setAttribute('aria-describedby',clock.id);
            s.end=add(scrub,'span');
            s.window=add(card,'small','sm-window');
            s.window.hidden=s.span<=30e6;
            const jump=us=>{
                s.time=us;
                refresh(s);
                if (!s.held) seek(index,us);
            };
            s.slider.addEventListener('input',()=>jump(Number(s.slider.value)));
            card.onclick=e=>{
                if (e.target.tagName!=='CANVAS') return;
                const rect=e.target.getBoundingClientRect();
                if (!rect.width) return;
                jump(Math.round(s.lo+Math.min(30e6,s.span)*(e.clientX-rect.left)/rect.width));
            };
        }
        for (const t of list) {
            const row=add(card,'div','sm-track');
            row.dataset.track=t.track;
            row.dataset.kind=t.kind;
            const head=add(row,'div','sm-name');
            const name=trackLabel(t);
            add(head,'b','',name);
            if (Number.isFinite(t.bps)) add(head,'small','','Avg '+rate(t.bps));
            if (!t.history) {
                if (!Number.isFinite(t.bps)) add(head,'small','',t.taggedBps?'Tagged '+rate(t.taggedBps):'Rate unavailable');
                continue;
            }
            const now=add(head,'span','sm-now');
            const graph=plot(row,'sm-rate',name+' bitrate over time');
            const audio=[], levels=t.kind==='audio' && s.levels?.find(l=>l.track===t.track);
            if (levels) for (const [n,ch] of levels.channels.entries()) {
                const label=levels.channels.length===1?'Mono':levels.channels.length===2?(n?'R':'L'):'Ch '+(n+1);
                const strip=add(row,'div','sm-channel');
                const wave=plot(strip,'sm-wave',name+' '+label+' waveform');
                const meters=add(strip,'div','sm-meters');
                add(meters,'small','',label);
                const meter=title=>{
                    const group=add(meters,'div');
                    add(group,'small','',title);
                    return add(group,'span');
                };
                audio.push({ch,levels,wave,envelope:levels.envelopes[n],peak:meter('PK'),rms:meter('RMS'),
                    reading:add(meters,'small','sm-reading')});
            }
            if (t.kind==='audio' && s.levels && !levels) add(row,'p','sm-note','Audio levels unavailable.');
            s.rows.push({history:t.history,values:t.values,max:t.max,graph,now,audio});
        }
        if (list.some(t=>t.kind==='audio' && t.history)) {
            if (s.measuring) add(card,'p','sm-note','Measuring audio tracks…');
            else if (!s.levels) key(card,'Measure audio tracks',()=>measure(s));
        }
        refresh(s,true);
    }
    async function measure(s) {
        if (s.levels || s.measuring || s.deck.cancel.signal.aborted) return;
        s.measuring=true;
        render(s);
        const controller=s.sound=new AbortController();
        try {
            const levels=await trackLevels(s.deck.source,controller.signal,trackBitrates);
            if (!controller.signal.aborted) s.levels=levels;
        } catch {
            if (!controller.signal.aborted) s.levels=[];
        } finally {
            if (s.sound===controller && !s.deck.cancel.signal.aborted) {
                s.measuring=false;
                render(s);
            }
        }
    }
    function activate(s) {
        if (!s.loaded && !s.deck.ts && !s.deck.pending) {
            s.loaded=true;
            const signal=s.deck.cancel.signal;
            trackBitrates(s.deck.source,signal,false,true).catch(()=>[]).then(tracks=>{
                if (signal.aborted) return;
                s.tracks=tracks.length?tracks:s.deck.header?.tracks||[];
                s.pending=false;
                s.tracks=s.tracks.map(t=>t.history?prepare(t):t);
                s.span=s.tracks.reduce((end,t)=>Math.max(end,t.history?.endUs||0),0);
                s.total=allTracks(s.tracks,s.span);
                activate(s);
            });
        }
        if (auto.checked && mode && mode!=='video' && !host.closest('[hidden]') && !s.levels && !s.measuring &&
            s.tracks.some(t=>t.kind==='audio' && t.history)) measure(s);
        else render(s);
    }
    function series() {
        const lines=[];
        for(const s of states.values()) {
            for(const t of (s.total?[s.total,...s.tracks]:s.tracks)) {
                if (!t.history || t.values.length>16384) continue;
                const {startUs,endUs,stepUs}=t.history;
                const points=[];
                t.values.forEach((value,i)=>{
                    if (!Number.isFinite(value)) return;
                    const lo=Math.max(startUs,i*stepUs),hi=Math.min(endUs,(i+1)*stepUs);
                    points.push({timeUs:Math.round((lo+hi)/2),value:value/1000});
                });
                if (points.length) lines.push({name:'Bitrate · '+trackLabel(t),side:s.index,unit:'kb/s',points});
            }
        }
        return lines;
    }
    function attach() {
        const index=bays.findIndex(b=>!b.hidden);
        mode=['all','audio','video'][index];
        if (index<0) return;
        const slot=index===0 && get('streams-panel').querySelector('.sm-slot');
        if (slot) slot.append(host);
        else bays[index].prepend(host);
        for (const s of states.values()) activate(s);
    }
    for (const bay of bays) bay.addEventListener('benchactive',attach);
    auto.addEventListener('change',()=>{
        for(const s of states.values()) if (!auto.checked) s.sound?.abort();
        else if (mode) activate(s);
    });
    deckFormat.watch((side,deck)=>{
        const previous=states.get(side), index=sides.indexOf(side);
        if (previous && previous.deck===deck && previous.wasPending===deck.pending) {
            if (previous.facts && !previous.card.hidden) info(previous);
            return;
        }
        if (previous && previous.deck!==deck) {
            states.delete(side);
            cards[index].replaceChildren();
            cards[index].onclick=null;
            cards[index].hidden=true;
        }
        if (deck) {
            const s=states.get(side) || {deck,card:cards[index],side,index,time:0,tracks:[],pending:!deck.ts};
            s.wasPending=deck.pending;
            if (!states.has(side)) deck.cancel.signal.addEventListener('abort',()=>s.sound?.abort(),{once:true});
            states.set(side,s);
            if (bays.some(b=>!b.hidden)) activate(s);
        }
    });
    note.textContent='File averages include overhead. Charts show up to 1 s of payload per reading, updated every 250 ms. Each has its own scale. Peak and RMS cover 100 ms. A dash means no reading.';
    attach();
    return {attach,setTime,series};
}

function streams(host,result,clocks,choices,monitor) {
    const rates=host.querySelector('.rate-monitor');
    const hasInputs=result.metadata?.some(Boolean);
    const labels=hasInputs?['Inputs','Capture','Intervals']:['Intervals','Capture'];
    if (hasInputs) add(host,'div','sm-slot').dataset.analysisView='Inputs';
    const grid=add(host,'div','console-grid');
    if (rates) {
        grid.dataset.analysisView=labels.join(' ');
        rates.dataset.analysisView='Rates';
        labels.splice(1,0,'Rates');
    }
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
            ['File size',(info.bytes/1048576).toFixed(2)+' MiB']
        ] : [['Input','Test pattern']];
        const local=info?.fileDecode || info?.queue || info?.ts;
        const samples=[['Preview',width+' × '+height],['Sample count',seq.length],
            ['First picture',sec(seq[0].timeUs/1000)],['Last picture',sec(seq.at(-1).timeUs/1000)],
            ['Observed rate',rate+' Hz']];
        const capture=[['Capture',info?.overview?'Overview':result.seek?'Time sampling':info?.decoded?(local?'Local FFmpeg':'Mac decoder'):info?.avc?'AVC decoder preview':'Presentation'],
            ...(info?.decoded ? [[local?'Decoded pictures':'Mac decoded frames',info.decoded]] : info?.avc ? [['AVC decoded frames',info.retained]] : [
                ['Browser frames',info?.presented??'—'],['Browser drops',info?.dropped??'—']]),
            ['Paired',result.pairs.length || '—'],['Capture gaps',result.skipped[i]?'Possible':'None reported']];
        const groups=[['Capture',capture],['Intervals',samples]];
        if (hasInputs) groups.push(['Inputs',items]);
        else samples.unshift(...items);
        if (info && !info.decoded && !info.avc)
            groups.push(['Inputs Capture',[['Callback counter gaps',info.callbackMisses??'—']]]);
        for (const [view,values] of groups) {
            const group=add(card,'div');
            group.dataset.analysisView=view;
            stats(group,values);
        }
        const deltas=seq.slice(1).map((s,k)=>(s.timeUs-seq[k].timeUs)/1000);
        const peak=deltas.reduce((high,v)=>Math.max(high,v),1);
        const origin = seq[0].timeUs;
        const at = fraction => (origin + fraction*span) / 1000;
        trace(card,'Sample intervals · ms',ink[i],deltas.map((v,k)=>({
            x:(seq[k+1].timeUs-origin)/Math.max(1,span),y:v,gap:!!seq[k+1].interrupted
        })),[0,peak*1.05],[sec(at(0)),'Max '+peak.toFixed(1)+' ms',sec(at(1))],at,clocks[i],'Sample intervals').dataset.analysisView='Intervals';
    }
    add(host,'p','caveat','Browser totals can include repeat displays. Callback gaps count missing presentation numbers. A final picture can go missing without a counter gap. Verify suspected losses with a native decode.').dataset.analysisView='Capture';
    return sections(host,'Stream measurements',labels,choices,label=>{
        if (label==='Inputs') monitor.attach();
    });
}

function soundCard(host, track, index, saveRows, source) {
    const {channels,channelCount,peakDb,rmsDb,hotSamples,silencePct,correlation,sampleRate,duration,start}=track;
    const levels=add(host,'div');
    levels.dataset.analysisView='Levels';
    stats(levels,[['Sample peak',db(peakDb)],['RMS',db(rmsDb)],['Render rate',sampleRate+' Hz'],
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
            // The final bin can be shorter than a full bin.
            return {x:((at(i)+at(i+1))/2-start)/duration,min:c.min[i],y:c.max[i]};
        });
        const channel='Audio · '+(channelCount===1?'Mono':k?'R':'L')+' · ';
        trace(host,name+' · peak '+db(c.peakDb),ink[index],rows,[-1,1],axes,clock,source,channel+'Waveform').dataset.analysisView='Waveform';
        trace(host,name+' · RMS '+db(c.rmsDb),ink[index],Array.from(c.rms,(v,i)=>({
            x:rows[i].x,y:20*Math.log10(Math.max(.0001,v))
        })),[-80,0],axes,clock,source,channel+'RMS').dataset.analysisView='RMS';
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

export function mountConsole({files,av1Deliveries,deckFormat,seekStream,seek,seekTime,stop,saveRows,inspectGap,reviewRate,audioChanged,ratesChanged,transportProgram,currentCadence,cueGap}) {
    const cadence=mountCadence(get('cadence-panel'),{seek,stop,saveRows,inspectGap,reviewRate,isCurrent:currentCadence,cueGap});
    selectBay();
    const sources=get('streams-panel'), sound=get('audio-panel'), sync=get('sync-panel');
    // Ratings has its own eligibility check. The test card and solo clips
    // still need its empty-state guidance after the other instruments load.
    const idle=document.querySelectorAll('.bay:not(#bay-ratings) .idle');
    const monitor=mountStreamMonitor(deckFormat,seekStream);
    const driftByTracks = new WeakMap();
    const choices=new Map();
    function notes(panel,label,id=label) {
        const box=add(panel,'details','analysis-details');
        add(box,'summary','',label);
        box.open=!!choices.get(id);
        box.addEventListener('toggle',()=>{if (box.isConnected) choices.set(id,box.open);});
        return box;
    }
    // A report bitrate link always opens the input rates, even if the
    // previous visit to Streams ended on another reading.
    let rateReader,streamViews;
    get('report-rates').addEventListener('click',()=>streamViews?.select('Rates'));
    let task,tracks=[],buttons=[],scans=[],result,position=0,gapSample=null,timing=null;
    // Every trace uses its source's clock. A gap can contain a picture from
    // just one deck, and an independent preview has a position per deck.
    const clocks=sides.map((_,side)=>({
        side,seekTime,
        get sequence(){return result?.sequences[side] ?? [];},
        get pair(){return gapSample?null:position;},
        get index(){
            if (gapSample) return gapSample[2]?.[side] ?? (gapSample[0]===side?gapSample[1]:null);
            const pair=result?.pairs[position];
            return pair ? (side?pair.candidate:pair.reference) : result?.positions?.[side];
        }
    }));
    // WebKit requires resume() in the original user gesture, before picture
    // analysis yields. Share one silent context only for this run's two scans.
    const packetDecoder=globalThis.webkit?.messageHandlers?.videoBenchAAC;
    let audioContext=null, audioReady=null;
    function releaseAudio() {
        audioContext?.close().catch(()=>{});
        audioContext=audioReady=null;
    }
    function prepareAudio() {
        if (packetDecoder || audioContext || !globalThis.AudioContext || !globalThis.AudioWorkletNode) return;
        try {
            audioContext=new AudioContext();
            audioReady=audioContext.resume().catch(()=>{});
        } catch { releaseAudio(); }
    }
    function clear() {
        task?.abort(); task=null;
        rateReader?.abort(); rateReader=streamViews=null;
        releaseAudio();
        get('instruments').hidden=true;
        tracks=[]; buttons=[]; scans=[]; result=null; position=0; gapSample=null; timing=null;
        for (const el of idle) el.hidden=false;
        for (const el of [sources,sound,sync]) emptyPanel(el);
        cadence.clear();
        monitor.attach();
    }
    function showSync() {
        emptyPanel(sync); timing=null;
        const panel=add(sync,'article','meter');
        add(panel,'h3','','Timing across matched pictures');
        const pts=videoOffsets(result);
        if (!pts.length) {
            add(panel,'p','','A shared picture timeline requires matched frames. Inspect each deck in Cadence or Audio.');
            return;
        }
        // The A clock includes unpaired pictures before and after the matches.
        const first=result.starts.a/1000;
        const origin=Math.min(first,result.sequences[0][0].timeUs/1000);
        const end=Math.max(result.sequences[0].at(-1).timeUs/1000,first+(tracks[0]?.duration||0)*1000);
        const span=Math.max(1,end-origin);
        function trend(title,rows,k,color,focus) {
            let bottom=Infinity,top=-Infinity;
            for (const p of rows) if (Number.isFinite(p[k])) {
                bottom=Math.min(bottom,p[k]);
                top=Math.max(top,p[k]);
            }
            const pad=Math.max(5,(top-bottom)*.12);
            return trace(panel,title,color,rows.map(p=>({x:(first+p.time-origin)/span,y:p[k],gap:p.gap,pair:p.pair,
                timeLabel:sec(p.time+result.starts.a/1000),offsetLabel:ms(p[k])})),[bottom-pad,top+pad],
                ['A '+sec(origin),ms(bottom)+' to '+ms(top),sec(origin+span)],
                fraction=>origin+fraction*span,clocks[0],k==='video'?'Video offset':'Relative A/V drift',
                k==='video'?seek:null,focus);
        }
        trend('Video offset · B − A',pts.map(p=>({...p,time:p.elapsed})),'video',ink[0]);
        const csv=['deck_a_time_ms,deck_b_time_ms,video_offset_ms,gap_before',
            ...pts.map(p=>[p.a,p.b,p.video,+p.gap].map(field).join(','))];
        key(panel,'Save picture timing ↓',()=>saveRows(csv,'videobench-video-timing.csv'));

        const limited=result.seek || result.partial.some(Boolean) || result.metadata?.some(m=>m?.overview);
        const both=!!(tracks[0] && tracks[1]);
        const envelopes=both && tracks.every(track=>track.syncEnvelope.length);
        if (!limited && envelopes && !driftByTracks.has(tracks))
            driftByTracks.set(tracks,estimateDrift(pts,tracks,result.starts));
        const windows=driftByTracks.get(tracks) || [];
        handoffCard(panel,result,pts,both?windows:null,seek);
        const guide=notes(panel,'Reading the timing graphs');
        add(guide,'p','caveat','Positive video offset means the picture occurs later in B. Times include the selected starts. Amber bands mark gaps between pairs.');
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
        const {time,text,reading}=driftReadout(peak.drift,peak.time+result.starts.a/1000,good.length,windows.length);
        const action=key(panel,peak.drift===0?'Inspect first usable window':
            'Inspect pair '+(peak.pair+1)+' near '+time,()=>seek(peak.pair));
        action.id='inspect-drift';
        timing={pair:peak.pair,text,action,reading};
        // The horizontal axis represents windows of audio, not frame indices.
        // Keep missing data blank and mark only the measured window.
        trend('Relative A/V drift · estimate',windows,'drift',ink[1],windows.indexOf(peak));
        stats(panel,[['Usable windows',good.length+' / '+windows.length],['Last change',ms(good.at(-1).drift)],
            ['Largest change',ms(peak.drift)],
            ['Min correlation',good.reduce((low,p)=>Math.min(low,p.r),1).toFixed(2)]]);
        if (result.tones) add(guide,'p','','Demo · B skips one picture at 8 fps. Its sound continues, so it falls 125 ms behind the picture.');
        add(guide,'p','caveat','Positive means B sound moved later relative to picture than at the first accepted window. The estimate compares 400 ms of sound every 250 ms, searching ±300 ms around the picture match. Amber blanks indicate insufficient evidence. Browser playback timing can vary. This cannot establish absolute lip sync.');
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
        const rates=get('cadence-panel').querySelector('.cd-clocks');
        if (rates) {
            const clocks=[...rates.children];
            const label=clocks.map(clock=>clock.querySelector('b').textContent).join(' · ');
            notes(rates,label,'cadence').append(...clocks);
        }
        rateReader?.abort();
        rateReader=new AbortController();
        streamRates(sources,result,files,rateReader.signal,ratesChanged,av1Deliveries);
        streamViews=streams(sources,result,clocks,choices,monitor);
        monitor.attach();
        const audioViews=sections(sound,'Audio measurements',['Waveform','RMS','Levels'],choices);
        audioViews.row.hidden=true;
        function showTrack(host,i) {
            soundCard(host,tracks[i],i,saveRows,clocks[i]);
            audioViews.row.hidden=false;
            audioViews.refresh();
        }
        const grid=add(sound,'div','console-grid');
        for (const [i,side] of sides.entries()) {
            const card=add(grid,'article','meter side-'+i);
            const top=add(card,'div','meter-top');
            const tone=result.tones?.[i];
            const title=tone?'Demo tone · '+tone.frequency+' Hz':packetDecoder?'Local audio':'Browser audio';
            add(top,'h3','','Deck '+letter(i)+' · '+title);
            if (tone) {
                const meter=createMeter(tone.sampleRate,tone.samples.length/tone.sampleRate);
                meter.push([tone.samples]);
                tracks[i]={...meter.result(),start:0};
                showTrack(card,i);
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
            // An isolated picture stream must never borrow a soundtrack from
            // the original multiplex. Keep the exact selection with this run.
            const program=info.ts && transportProgram?.(side);
            const copyAAC=program?.file===file && document.createElement('audio').canPlayType('audio/mp4; codecs="mp4a.40.2"');
            const requested=!info.remote && Number.isFinite(info.analysisDuration) && info.analysisDuration>0
                ? info.analysisDuration : 4;
            const duration=Math.min(requested,info.duration-start);
            function displayTrack(track) {
                hint.textContent=letter(i)+' · '+sec(start*1000)+' to '+sec((start+track.duration)*1000);
                showTrack(out,i);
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
                    const options={start,duration,signal:controller.signal,progress};
                    let input=file, data;
                    if (packetDecoder && file instanceof Blob) {
                        const {meterAAC}=await import('./quick-encode.js?v=studio1815');
                        const packets=await meterAAC(file,start+duration,controller.signal,program,info);
                        if (packets && !packets.edit?.delay) {
                            data=await measurePackets(packets,options,batch=>packetDecoder.postMessage(batch));
                        }
                    }
                    // When AAC is unavailable, let the operator start the
                    // playback meter. Never stall automatic comparison on an
                    // output-device request in the sandboxed Mac app.
                    if (packetDecoder && !data && automatic===true)
                        throw new Error('No compatible AAC interval. Choose Measure '+letter(i)+' to try playback audio.');
                    if (!data && copyAAC) {
                        // Activate in the manual gesture, before parsing the TS.
                        if (automatic!==true) prepareAudio();
                        const {transportAudioPreview}=await import('./quick-encode.js?v=studio1815');
                        input=await transportAudioPreview(program,info,controller.signal);
                    }
                    data??=await analyzeAudio(input,{...options,
                        context:automatic===true || copyAAC ? audioContext : null});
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
                        if (copyAAC && automatic!==true) releaseAudio();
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
        add(notes(sound,'About the audio measurements'),'p','caveat',result.tones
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
    const cadenceBay=get('bay-cadence');
    cadenceBay.addEventListener('benchactive',()=>{if(gapSample)cadence.gap(...gapSample);else if(result)cadence.update(position);});
    const traceBays=[sources,sound,sync].map(panel=>panel.closest('.bay'));
    function moveTraces(bay) {
        for (const chart of bay.querySelectorAll('.trace canvas')) traces.get(chart)?.move();
    }
    for (const bay of traceBays) bay.addEventListener('benchactive',()=>moveTraces(bay));
    function followTracks() {
        for (const clock of clocks) monitor.setTime(clock.side,clock.sequence[clock.index]?.timeUs);
    }
    return {show,clear,audioEvidence,sourceTime:monitor.setTime,traces(){
        const series=[];
        for (const panel of [sources,sound,sync]) for (const chart of panel.querySelectorAll('.trace canvas')) {
            const data=traces.get(chart)?.series();
            if (data?.points.length) series.push(data);
        }
        return series.concat(monitor.series());
    },timingFinding:()=>timing,gap(side,n,all=false,indices){
        gapSample=[side,n,indices];
        followTracks();
        if (all || !cadenceBay.hidden) cadence.gap(side,n);
        for (const bay of traceBays) if (all || !bay.hidden) moveTraces(bay);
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
        followTracks();
        if (all || !cadenceBay.hidden) cadence.update(i);
        for (const bay of traceBays) if (all || !bay.hidden) moveTraces(bay);
    }};
}

// Inclusive sample bounds. Only observed endpoints establish a span. Do not
// extend a reading to the next picture or infer a duration for the last one.
export function graphRange(points, first, last, low=-Infinity, high=Infinity) {
    const values=[], runs=[];
    let min=Infinity,max=-Infinity,sum=0,least,most,prior=0,outside=0,outsideUs=0,observedUs=0;
    for (let i=first;i<=last;i++) {
        const {value,min:bottom=value,timeUs,gap}=points[i];
        if (!Number.isFinite(value)) {prior=0;continue;}
        if (bottom<min) {min=bottom;least=i;}
        if (value>max) {max=value;most=i;}
        sum+=value;
        values.push(points[i].min==null?value:Math.max(Math.abs(bottom),Math.abs(value)));
        const flag=(bottom<low?1:0)|(value>high?2:0);
        const dt=i>first && !gap && Number.isFinite(points[i-1].value)?timeUs-points[i-1].timeUs:0;
        if (dt>0) observedUs+=dt;
        if (flag) {
            outside++;
            if (dt>0 && (prior&flag)) {
                outsideUs+=dt;
                runs.at(-1).end=i;
            } else runs.push({start:i,end:i});
        }
        prior=flag;
    }
    values.sort((a,b)=>a-b);
    const n=values.length;
    return {n,least,most,runs,outside,outsideUs,observedUs,mean:n && points[first].min==null?sum/n:null,
        percentiles:n?[.05,.5,.95].map(p=>values[Math.ceil(n*p)-1]):[]};
}

// A preview can cover just part of a full-file quality trace. Keep each
// scene inside the preview and never pull an earlier audio bin into a cut.
function sceneBands(cues,preview) {
    if (!preview?.length) return [];
    const first=preview[0].timeUs,last=preview.at(-1).timeUs;
    const cuts=cues.filter(p=>p.cue==='cut' && p.timeUs>first && p.timeUs<last);
    if (!cuts.length) return [];
    return [preview[0],...cuts].map(({timeUs},i)=>({
        startUs:timeUs,endUs:cuts[i]?.timeUs??last,number:i+1,final:i===cuts.length
    }));
}

export function graphScenes(points,cues,preview) {
    let i=0;
    const ranges=[];
    for (const {startUs,endUs,number,final} of sceneBands(cues,preview)) {
        while (i<points.length && points[i].timeUs<startUs) i++;
        const start=i;
        while (i<points.length && (final?points[i].timeUs<=endUs:points[i].timeUs<endUs)) i++;
        if (i>start) ranges.push({start,end:i-1,number});
    }
    return ranges;
}

// Use preview times, not the nearest audio bin or the full file's endpoints.
// Very short sections keep their color even when their label cannot fit.
function drawSceneBands(ctx,bands,x,start,end,cursor) {
    ctx.save();
    ctx.textAlign='center';
    ctx.font='600 11px system-ui';
    for (const {startUs,endUs,number} of bands) {
        if (endUs<=start || startUs>=end) continue;
        const left=x(Math.max(start,startUs)),right=x(Math.min(end,endUs));
        const width=right-left;
        const active=number===cursor;
        ctx.fillStyle=active?'#9aecd6':number%2?'#284369':'#405e80';
        ctx.fillRect(left,1,Math.max(width-1,Math.min(width,1)),18);
        if (width<13) continue;
        const text=['Scene '+number,'S'+number,String(number)].find(t=>ctx.measureText(t).width+6<=width);
        if (!text) continue;
        ctx.fillStyle=active?'#082c2b':'#f1f7ff';
        ctx.fillText(text,(left+right)/2,14);
    }
    ctx.restore();
}

// Inactive slots never supply an active B clock or an image. Re-index a
// verified score by source frame ID, or a preview by exact A timestamp.
export function variantCurve(line, slot, score) {
    const values=new Map();
    let candidateCount;
    if (line.quality) {
        const saved=slot.graph?.score, data=slot.graph?.data;
        if (!score || !saved || !data || saved.source_sha256[0]!==score.source_sha256[0] ||
            saved.counts[0]!==line.points.length || score.counts[0]!==saved.counts[0] ||
            ['engine','version','signal','kernel','format'].some(k=>saved[k]!==score[k]) ||
            ['target','assumed709'].some(k=>saved[k].some((v,i)=>v!==score[k][i]))) return;
        const column=data.columns.indexOf(line.scoreKey);
        if (column<0) return;
        candidateCount=saved.counts[1];
        for (const row of data.rows) values.set(line.points[row[0]].timeUs,
            {value:row[column+3],candidate:row[1],reference:row[0]});
    } else {
        if (!line.pairKey) return;
        const {sequences,pairs}=slot.snapshot.result;
        candidateCount=(sequences[1]||sequences[0]).length;
        for (const p of pairs) {
            const sample=sequences[0][p.reference];
            values.set(sample.timeUs,{value:p[line.pairKey],candidate:p.candidate,
                reference:p.reference,gap:sample.interrupted});
        }
    }
    let prior,common=0;
    const points=line.points.map(({timeUs,value})=>{
        const p=values.get(timeUs);
        if (Number.isFinite(value) && Number.isFinite(p?.value)) common++;
        const gap=p && (p.gap || !prior || prior.candidate+1!==p.candidate || prior.reference+1!==p.reference);
        prior=p;
        return {timeUs,value:p?.value??null,gap};
    });
    if (common) return {name:line.name,side:0,unit:line.unit,points,candidateCount,common};
}

// The marked tile is a measured preview RGB difference. It cannot localize
// a whole-frame VMAF score and does not establish a visible defect.
function differenceTile(a,b) {
    if (!a || a.width!==b?.width || a.height!==b.height) return;
    const {width,height}=a, sums=Array(9).fill(0),counts=Array(9).fill(0);
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        const tile=3*Math.floor(3*y/height)+Math.floor(3*x/width), j=4*(y*width+x);
        for (let k=j;k<j+3;k++) sums[tile]+=(a.data[k]-b.data[k])**2;
        counts[tile]+=3;
    }
    const errors=sums.map((sum,i)=>sum/Math.max(1,counts[i]));
    const max=Math.max(...errors);
    if (max>Math.min(...errors)) return errors.indexOf(max)+1;
}

// Build expanded plots only while the dialog is open. Each series retains
// its own media clock. A and B can drift or jump at different picture numbers.
// Save the actual measurement times, retaining nulls and breaks in the trace.
// Numeric columns never contain user-provided text or untrusted clip names.
export function graphRangeRows(line,range) {
    const {points,side}=line,{first,last}=range;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first<0 || last>=points.length || last<first)
        throw new RangeError('Select readings within the trace.');
    const low=Number.isFinite(range.low)?range.low:-Infinity;
    const high=Number.isFinite(range.high)?range.high:Infinity;
    const number=value=>Number.isFinite(value)?value:'';
    const rows=['deck,reading,time_us,value,bin_min,break_before,minimum_limit,maximum_limit,outside'];
    for (let i=first;i<=last;i++) {
        const {timeUs,value,min,gap}=points[i];
        const outside=Number.isFinite(value)?Number((Number.isFinite(min)?min:value)<low || value>high):'';
        rows.push([side?'B':'A',i+1,number(timeUs),number(value),number(min),
            Number(!!gap || i>first && !Number.isFinite(points[i-1].value)),
            number(low),number(high),outside].join(','));
    }
    return rows;
}

export function mountGraphViewer({read,stop,seekTime,saveRows,traces:measurements,alternatives}) {
    const ui=name=>get('graphs-'+name);
    const open=ui('open'), dialog=ui('view'), host=ui('plots'), slider=ui('position');
    const metric=ui('metric'), second=ui('second'), clock=ui('clock'), help=ui('help');
    const hint=help.textContent;
    let moment=[null,null],matched=false,series=[],plots=[],zoom=1,selected=null;
    let hiddenTime=null;
    let lastMetric='',lastSecond='',lastTab='',drag=null,pictureChoice;
    const scenes=ui('scenes'),jump=ui('jump'),floor=ui('low'),ceiling=ui('high');
    const ranges=new Map(),thumbs=[ui('a'),ui('b')];
    let bounds, variants, comparisons=[], cues, bands, anchor, events, pairIds;
    const stamp=t=>t==null?'—':(t/1e6).toFixed(6)+' s';
    const label=line=>letter(line.side)+' · '+line.name;
    const units=line=>line.unit?' ('+line.unit+')':'';
    const rounded=n=>Number(n.toFixed(3)).toString();
    const limit=(n,a,b)=>Math.max(a,Math.min(b,n));
    const primary=()=>series[metric.selectedIndex];
    const secondary=()=>comparisons[second.selectedIndex-1];
    function nearest(points,t) {
        let l=0,r=points.length-1;
        while(l<r) {
            const mid=(l+r)>>>1;
            if (points[mid].timeUs<t) l=mid+1;
            else r=mid;
        }
        return l>0 && t-points[l-1].timeUs<=points[l].timeUs-t ? l-1:l;
    }
    function focus(line) {
        if (selected?.line===line) return selected.index;
        const t=cursorTime(line);
        return t==null?null:nearest(line.points,t);
    }
    function cursorTime(line) {
        if (selected?.state==='unlinked' && selected.line!==line) return null;
        if (selected?.side===line.side) return selected.timeUs;
        return selected?.state==='outside'?null:moment[line.side];
    }
    // Audio bins can fall between preview ticks or beyond the last picture.
    // Carry only their clock across plots and tabs, never the old sample arrays.
    const independent=line=>line && !line.quality && !line.variant && !line.pairKey;
    function releaseTrace() {
        if (!selected?.line) return;
        const {line,side,timeUs,state}=selected;
        selected=independent(line) && (state==='nearest' || state==='outside') ? {side,timeUs,state} : null;
    }
    function collect(result,lines=measurements()) {
        cues=[0,1].map(side=>lines.find(s=>s.side===side && s.pictureMetric)?.points.filter(p=>p.cue) || []);
        bands=cues.map((list,side)=>sceneBands(list,result.sequences[side]));
        pairIds=new Map(result.pairs.map((p,i)=>[p.reference,i+1]));
        if(result.pairs.length){
            const pairs=new Map(result.pairs.map((pair,i)=>[pair.reference,{...pair,i}]));
            for(const [name,key,unit] of [['Hash distance','distance','bits'],['Preview RGB error','mse','MSE']]){
                const points=result.sequences[0].map(({timeUs,interrupted},i)=>{
                    const p=pairs.get(i);
                    return {timeUs,value:p?.[key]??null,gap:interrupted || p?.i>0 && result.pairs[p.i-1].candidate+1!==p.candidate};
                });
                lines.push({name,side:0,unit,points,pairKey:key,candidateCount:result.sequences[1].length});
            }
        }
        return lines.filter(line=>line.points.length);
    }
    function pictures() {
        const result=read(),line=primary();
        const outside=selected?.state==='outside', unlinked=selected?.state==='unlinked';
        const indices=moment.map((us,side)=>outside || unlinked || us==null?null:nearest(result.sequences[side],us));
        const frames=indices.map((index,side)=>index==null?null:result.sequences[side][index].image);
        const busy=line.pictureMetric==='peak',t=moment[line.side];
        const point=t==null?null:line.points[nearest(line.points,t)];
        const tile=outside || unlinked?null:busy?point?.region:matched?differenceTile(...frames):null;
        const deck=variants?' · B'+(variants.active+1):'';
        ui('picture').textContent=unlinked?(Number.isFinite(selected.line.points[selected.index].value)?'Full-file score':'Unlinked observation'):
            outside?'Outside preview':matched?'Pair '+pairIds.get(indices[0])+' / '+result.pairs.length+deck:
            (result.pairs.length?'Unpaired · ':'Preview · ')+frames.map((f,i)=>f?letter(i):'').filter(Boolean).join(' + ');
        const where=tile?['Top left','Top center','Top right','Middle left','Center','Middle right',
            'Bottom left','Bottom center','Bottom right'][tile-1]:'';
        ui('region').textContent=unlinked?selected.reason:outside?'No preview at this time':selected?.state==='nearest'?'Nearest preview picture':
            tile?where+' · '+(busy?letter(line.side)+' peak activity':'peak preview RGB error'):
            matched?'Preview pictures':result.pairs.length?'No verified partner':'Independent deck';
        thumbs.forEach((canvas,i)=>{
            const image=frames[i];
            canvas.width=image?.width||160;canvas.height=image?.height||90;
            canvas.setAttribute('aria-label',letter(i)+' '+(image?stamp(moment[i]):'No preview picture'));
            const ctx=canvas.getContext('2d');
            if (!image) {
                ctx.fillStyle='#ffc484';ctx.fillRect(65,43,30,4);
                return;
            }
            ctx.putImageData(image,0,0);
            if (tile && !selected?.state && (!busy || line.side===i)) {
                const w=canvas.width/3,h=canvas.height/3;
                ctx.lineWidth=Math.max(2,w/17);
                ctx.strokeStyle='#ffdf63';
                ctx.strokeRect((tile-1)%3*w,Math.floor((tile-1)/3)*h,w,h);
            }
        });
    }
    function sceneChoices() {
        const {points,side}=primary(),last=points.length-1;
        anchor=[[0,last]];
        scenes.replaceChildren(new Option('Entire trace','0'));
        for (const {start,end,number} of graphScenes(points,cues[side],read().sequences[side])) {
            scenes.add(new Option('Scene '+number+' · '+stamp(points[start].timeUs),anchor.length));
            anchor.push([start,end]);
        }
        let which=anchor.findIndex(([a,b])=>a===bounds.first && b===bounds.last);
        if (which<0) {
            which=anchor.length;
            scenes.add(new Option('Custom range',which));
        }
        scenes.selectedIndex=which;
    }
    const seconds=us=>rounded(us/1e6)+' s';
    function analyze() {
        const line=primary(),{points,side}=line,{first,last}=bounds;
        const low=floor.value===''?-Infinity:floor.valueAsNumber;
        const high=ceiling.value===''?Infinity:ceiling.valueAsNumber;
        const valid=!floor.validity.badInput && !ceiling.validity.badInput && low<=high;
        const limited=valid && (Number.isFinite(low)||Number.isFinite(high));
        const stats=graphRange(points,first,last,valid?low:-Infinity,valid?high:Infinity);
        const {n,runs,least,most,outside,outsideUs,observedUs}=stats;
        plots[0].analysis={...stats,first,last,limited,low,high};
        if (plots[1]?.line.variant) {
            plots[1].analysis={...graphRange(plots[1].line.points,first,last,valid?low:-Infinity,valid?high:Infinity),
                first,last,limited,low,high};
        }
        const save=ui('export');
        save.disabled=!valid || !n;
        const rows=last-first+1, readings=rows===1?'Reading '+(first+1):'Readings '+(first+1)+'–'+(last+1);
        ui('csv-range').textContent=!valid?'CSV unavailable until the limits are valid.':
            !n?'CSV needs at least one measured value.':
            'CSV · '+label(line)+units(line)+' · '+readings+' · '+
            rows+(rows===1?' row':' rows')+' · '+n+' measured · '+(rows-n)+' blank. '+
            'Times are in microseconds. Zoom only changes the view.';
        save.onclick=()=>{
            if (save.disabled) return;
            // Keep the slug inside the Apple export allowlist even after truncation.
            const metricName=line.name.toLowerCase().replace(/[^a-z0-9]+/g,'-')
                .replace(/^-/,'').slice(0,60).replace(/-$/,'') || 'metric';
            saveRows(graphRangeRows(line,plots[0].analysis),'VideoBench-'+letter(side)+'-'+metricName+'-range.csv');
        };
        const board=ui('events'),longest=ui('longest');
        board.replaceChildren();
        board.hidden=longest.hidden=!runs.length;
        longest.onclick=null;
        if (runs.length) {
            const ranked=runs.map(({start,end})=>({start,end,us:points[end].timeUs-points[start].timeUs}))
                .sort((a,b)=>b.us-a.us || a.start-b.start);
            const largest=ranked[0];
            longest.hidden=!largest.us;
            longest.textContent='Longest · '+seconds(largest.us)+' ↗';
            longest.onclick=()=>inspect(line,largest.start);
            for (const row of ranked.slice(0,5)) {
                const key=add(board,'button','gx-event');
                key.type='button';
                key.onclick=()=>inspect(line,row.start);
                const sample=points[row.start];
                const below=(sample.min??sample.value)<low;
                const direction=below && sample.value>high?'Both':below?'Low':'High';
                add(key,'b','',direction);
                add(key,'span','',stamp(sample.timeUs));
                const rail=add(key,'span','gx-bar');
                rail.setAttribute('aria-hidden','true');
                add(rail,'i').style.width=(largest.us?100*row.us/largest.us:0)+'%';
                add(key,'span','',row.us?seconds(row.us):'Isolated');
            }
            if (runs.length>5) add(board,'small','','Showing the five longest. Inspect lists all '+runs.length+'.');
        }
        const all=first===0 && last===points.length-1;
        const coverage=n+'/'+(last-first+1)+' '+letter(side)+' readings'+
            (all && line.candidateCount?' · '+n+'/'+line.candidateCount+' B':'');
        ui('summary').textContent=!valid?'Check limits':coverage+(limited?' · '+outside+' outside · '+(observedUs?seconds(outsideUs):'No duration'):'');
        ui('review').textContent=!valid?'Enter valid numbers. The minimum must be at or below the maximum.':
            'Selected · '+stamp(points[first].timeUs)+' – '+stamp(points[last].timeUs)+' · '+(line.unit||line.name)+' · '+
            seconds(observedUs)+' across connected samples'+(limited?' · '+runs.length+(runs.length===1?' excursion':' excursions'):'')+
            (!n?' · No readings in this range':' · Min '+rounded(points[least].min??points[least].value)+
                (stats.mean==null?'':' · Mean '+rounded(stats.mean))+' · Max '+rounded(points[most].value));
        jump.replaceChildren(new Option('Jump to…',''));
        events=[];
        function mark(title,i,action) {
            const text=title+(i==null?'':' · '+stamp(points[i].timeUs));
            jump.add(new Option(text,events.length));
            events.push(action||(()=>inspect(line,i)));
        }
        if (n) {
            mark('Minimum',least);
            mark('Maximum',most);
        }
        const lo=points[first].timeUs,hi=points[last].timeUs;
        for (const gap of read().gaps||[]) {
            if (gap.side===side && (gap.timeUs<lo || gap.timeUs>hi)) continue;
            if (gap.side!==side && !all) continue;
            mark('Unpaired '+gap.label+' · '+stamp(gap.timeUs),null,()=>{
                selected=hiddenTime=null;
                if (!seekTime(gap.side,gap.timeUs)) return;
                if (moment[side]==null) {
                    const other=series.find(s=>s.side===gap.side && s.pictureMetric==='luma');
                    if (other) {
                        metric.value=label(other);
                        metric.onchange();
                        return;
                    }
                }
                help.textContent=guide();
                draw();
            });
        }
        for (const cue of cues[side]) {
            if (cue.timeUs<lo || cue.timeUs>hi) continue;
            if (cue.cue==='cut') {
                mark('Cut cue · '+stamp(cue.timeUs),null,()=>{
                    if (!seekTime(side,cue.timeUs)) return;
                    selected=hiddenTime=null;
                    help.textContent=guide();
                    draw();
                });
            } else mark('Flash cue',nearest(points,cue.timeUs));
        }
        for (const {start,end} of runs)
            mark(start===end?'Isolated reading':'Outside for '+seconds(points[end].timeUs-points[start].timeUs),start);
        draw();
    }
    function setRange(first,last) {
        Object.assign(bounds,{first,last});
        sceneChoices();
        analyze();
    }
    scenes.onchange=()=>{
        const range=anchor[scenes.selectedIndex];
        if (!range) return;
        setRange(...range);
        inspect(primary(),range[0]);
    };
    ui('start').onclick=()=>{
        const i=Number(slider.value);
        setRange(i,i>bounds.last?primary().points.length-1:bounds.last);
    };
    ui('end').onclick=()=>{
        const i=Number(slider.value);
        setRange(i<bounds.first?0:bounds.first,i);
    };
    floor.oninput=ceiling.oninput=()=>{
        bounds.low=floor.value; bounds.high=ceiling.value;
        analyze();
    };
    ui('reset').onclick=()=>{
        floor.value=ceiling.value=bounds.low=bounds.high='';
        setRange(0,primary().points.length-1);
    };
    jump.onchange=()=>{
        const i=jump.selectedIndex-1;
        jump.selectedIndex=0;
        events[i]?.();
    };
    function inspect(line,index) {
        const point=line.points[index];
        hiddenTime=null;
        selected={line,index,side:line.side,timeUs:point.timeUs,otherUs:point.otherUs};
        if (line.quality || (line.variant && primary().quality)) {
            const reason=line.seekPicture ? line.seekPicture(index) : 'Score belongs to another comparison';
            if (reason) Object.assign(selected,{state:'unlinked',reason});
        } else {
            const found=seekTime(line.side,point.timeUs,undefined,line.interval);
            const exact=found && Math.abs(moment[line.side]-point.timeUs)<=1;
            selected.state=!found?'outside':!exact?'nearest':'';
        }
        help.textContent=guide();
        draw();
    }
    function makePlot(line) {
        const box=add(host,'figure','gx-plot');
        const cap=add(box,'figcaption');
        const title=add(cap,'b','',label(line)+units(line));
        const value=add(cap,'output');
        const canvas=add(add(box,'div','gx-frame'),'canvas');
        canvas.setAttribute('aria-label',title.textContent+' over time');
        canvas.setAttribute('role','slider');
        canvas.setAttribute('aria-valuemin','0');
        canvas.setAttribute('aria-valuemax',line.points.length-1);
        canvas.tabIndex=0;
        const stats=add(box,'div','gx-stats'),coverage=add(stats,'div'),info=add(stats,'div');
        const plot={line,canvas,value,info,coverage,title,left:0,right:0,start:0,end:0};
        function pointAt(event) {
            const x=event.clientX-canvas.getBoundingClientRect().left;
            const fraction=limit((x-plot.left)/(plot.right-plot.left),0,1);
            inspect(line,nearest(line.points,plot.start+fraction*(plot.end-plot.start)));
        }
        canvas.onpointerdown=e=>{
            if (e.button!==0 || !e.isPrimary) return;
            canvas.setPointerCapture(e.pointerId);
            drag=plot;
            pointAt(e);
        };
        canvas.onpointermove=e=>{if(drag===plot && canvas.hasPointerCapture(e.pointerId))pointAt(e);};
        canvas.onlostpointercapture=()=>{drag=null;draw();};
        canvas.onkeydown=e=>{
            const i=focus(line)??0, last=line.points.length-1;
            const next={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:last}[e.key];
            if (next===undefined)return;
            e.preventDefault();
            e.stopPropagation();
            inspect(line,limit(next,0,last));
        };
        return plot;
    }
    function paint(plot) {
        const {canvas,line,value,info}=plot, {points,side,unit}=line;
        const width=canvas.clientWidth,height=canvas.clientHeight;
        if (!width || !height)return;
        const ratio=Math.min(2,devicePixelRatio||1);
        canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
        const ctx=canvas.getContext('2d');
        ctx.scale(ratio,ratio);
        const parallel=plots[1]?.line.variant;
        const cursor=cursorTime(line);
        const index=cursor==null?null:nearest(points,cursor),point=index==null?null:points[index];
        const shared=plots[1]?.line.side===plots[0].line.side;
        const first=shared?Math.min(...plots.map(p=>p.line.points[0].timeUs)):points[0].timeUs;
        const last=shared?Math.max(...plots.map(p=>p.line.points.at(-1).timeUs)):points.at(-1).timeUs;
        const span=Math.max(1,(last-first)/zoom);
        plot.left=width>485?74:56;plot.right=width-12;
        if((drag!==plot && !(shared && drag)) || plot.end<=plot.start){
            plot.start=limit((cursor??first)-span/2,first,last-span);
            plot.end=plot.start+span;
        }
        const {left,right,start,end}=plot,sections=bands[side],top=sections.length?28:15,bottom=height-25;
        const current=cursor==null?null:sections.find(({startUs,endUs,final})=>
            cursor>=startUs && (cursor<endUs || final && cursor===endUs));
        // The nearest endpoints may be outside the window. Count only
        // timestamps in view, including slots whose reading is unavailable.
        let slots=0,count=0,low=Infinity,high=-Infinity,sum=0;
        const from=nearest(points,start), to=nearest(points,end);
        for(let i=from;i<=to;i++){
            const p=points[i];
            if(p.timeUs<start || p.timeUs>end)continue;
            slots++;
            if(!Number.isFinite(p.value))continue;
            low=Math.min(low,p.min??p.value);
            high=Math.max(high,p.value);
            sum+=p.value;count++;
        }
        const suffix=unit?' '+unit:'';
        const wave=points[from].min!=null;
        const coverage=slots?'Window · '+count+'/'+slots+' readings':'No sample times in view';
        plot.coverage.textContent=zoom>1?coverage+' · '+stamp(start)+' – '+stamp(end):'';
        const a=plot.analysis;
        if (a) {
            const statistics=a.percentiles.map((v,i)=>['P05','P50','P95'][i]+'\u00a0'+rounded(v)).join(' · ');
            info.textContent=(a.first || a.last!==points.length-1?'Range':'Trace')+' · '+a.n+'/'+(a.last-a.first+1)+
                (a.n?' · '+statistics+(unit?'\u00a0'+unit:''):' · No readings')+(a.limited?' · Outside '+seconds(a.outsideUs):'');
        } else {
            const samples=zoom>1?'':count+' samples · ';
            info.textContent=count?samples+'Min '+rounded(low)+' · '+(wave?'':'Mean '+rounded(sum/count)+' · ')+'Max '+rounded(high)+suffix:
                zoom>1?'':'No measurements in this window';
        }
        if (parallel) {
            const other=plots[plot===plots[0]?1:0].line.points;
            for(let i=from;i<=to;i++) if (Number.isFinite(other[i].value) && other[i].timeUs>=start && other[i].timeUs<=end) {
                low=Math.min(low,other[i].value);
                high=Math.max(high,other[i].value);
            }
        }
        const exact=point && cursor!=null && Math.abs(point.timeUs-cursor)<=1;
        const aligned=!line.quality || selected?.line===line || (matched && moment[1]!=null &&
            point?.otherUs!=null && Math.abs(point.otherUs-moment[1])<=1);
        const show=point && point.timeUs>=start && point.timeUs<=end && cursor!=null &&
            cursor>=points[0].timeUs-1 && cursor<=points.at(-1).timeUs+1 && Number.isFinite(point.value) && aligned &&
            (exact || !line.quality && !point.gap && !points[index+1]?.gap);
        const reading=show?(!exact?'Nearest · ':'')+stamp(point.timeUs)+'  ·  '+
            (point.min==null?'':rounded(point.min)+' … ')+rounded(point.value)+suffix:
            stamp(cursor)+(line.quality?' · No matching score':' · No reading');
        value.textContent=reading;
        canvas.setAttribute('aria-valuenow',index??0);
        const where=current?' · '+letter(side)+' preview scene '+current.number+' of '+sections.length:'';
        canvas.setAttribute('aria-valuetext',reading+where);
        const hasScale=Number.isFinite(low);
        if (!hasScale) {low=0;high=1;}
        if(low===high){low-=.5;high+=.5;}
        const x=t=>left+(right-left)*(t-start)/(end-start);
        if (sections.length) drawSceneBands(ctx,sections,x,start,end,current?.number);
        const y=v=>bottom-(bottom-top)*(v-low)/(high-low);
        ctx.font='11px ui-monospace, monospace';ctx.textAlign='right';
        ctx.fillStyle='#bad0d3';ctx.strokeStyle='#284349';ctx.lineWidth=1;
        const ticks=height<165?2:4;
        for(let i=0;i<=ticks;i++){
            const n=low+(high-low)*i/ticks, py=y(n);
            if (hasScale) ctx.fillText(rounded(n),left-8,py+4,left-10);
            ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
        }
        const divisions=width<500?2:5;
        for(let k=0;k<=divisions;k++) {
            const t=start+(end-start)*k/divisions,px=x(t);
            ctx.textAlign=k===0?'left':k===divisions?'right':'center';
            ctx.fillText((t/1e6).toFixed(span<1e6?4:2)+'s',px,height-6);
            ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();
        }
        ctx.save();ctx.beginPath();ctx.rect(left-2,top-3,right-left+4,bottom-top+6);ctx.clip();
        if (a) {
            const inside=x(points[a.first].timeUs),outside=x(points[a.last].timeUs);
            ctx.fillStyle='#0008';
            if (a.first>0) ctx.fillRect(left,top,Math.max(0,inside-left),bottom-top);
            if (a.last<points.length-1) ctx.fillRect(right,top,Math.min(0,outside-right),bottom-top);
            if (a.limited && hasScale) {
                ctx.fillStyle='#ff799544';
                for (const run of a.runs) {
                    const px=x(points[run.start].timeUs);
                    ctx.fillRect(px-2,top,Math.max(4,x(points[run.end].timeUs)-px+4),bottom-top);
                }
                ctx.fillStyle='#ff90ac';
                for(const v of [a.low,a.high]) if (v>=low && v<=high)
                    ctx.fillRect(inside,y(v)-1,Math.max(2,outside-inside),2);
            }
        }
        ctx.fillStyle='#7dbbff';
        for (const cue of cues[side]) {
            if (cue.timeUs<start || cue.timeUs>end) continue;
            const px=x(cue.timeUs);
            ctx.fillRect(px-1,top,2,bottom-top);
            ctx.fillRect(px-4,top,8,cue.cue==='cut'?3:8);
        }
        const color=line.variant?ink[1]:ink[side];
        ctx.strokeStyle=ctx.fillStyle=color;
        ctx.lineWidth=wave?1:1.6;
        let connected=false;
        ctx.beginPath();
        for(let i=from;i<=to;i++){
            const p=points[i],px=x(p.timeUs);
            if (!Number.isFinite(p.value)){
                ctx.fillStyle='#ffb46b';ctx.fillRect(px-2,top,4,bottom-top);ctx.fillStyle=color;
                connected=false;continue;
            }
            if (!count) continue;
            if (p.gap && i) {
                ctx.fillStyle='#ffb46b55';
                const edge=x(points[i-1].timeUs);
                ctx.fillRect(edge,top,Math.max(3,px-edge),bottom-top);
                ctx.fillStyle=color;
            }
            if(p.min!=null)ctx.moveTo(px,y(p.min));
            else if(!connected || p.gap)ctx.moveTo(px,y(p.value));
            ctx.lineTo(px,y(p.value));
            if(to-from<width/5 || !connected)ctx.fillRect(px-1.5,y(p.value)-1.5,3,3);
            connected=true;
        }
        ctx.stroke();
        if(cursor!=null){
            ctx.fillStyle='#fff';ctx.fillRect(x(cursor)-.75,top,1.5,bottom-top);
            if(show){ctx.beginPath();ctx.arc(x(point.timeUs),y(point.value),4,0,Math.PI*2);ctx.fill();}
        }
        if (!count) {
            const message=zoom===1?'No readings on this trace.':
                a?.n?'No readings here. Try Fit.':'No readings in this window.';
            const cx=(left+right)/2,cy=(top+bottom)/2;
            ctx.font='600 13px system-ui';ctx.textAlign='center';
            const w=Math.max(16,Math.min(right-left,ctx.measureText(message).width+20));
            ctx.fillStyle='#06151a';ctx.fillRect(cx-w/2,cy-15,w,30);
            ctx.fillStyle='#ffcc97';ctx.fillText(message,cx,cy+5,w-12);
        }
        ctx.restore();
    }
    function draw() {
        if(!dialog.open || !plots.length)return;
        const line=primary(), index=focus(line)??0;
        const times=selected?.state==='outside' || selected?.state==='unlinked'?
            moment.map((_,i)=>i===selected.side?selected.timeUs:selected.otherUs):moment;
        clock.textContent='A '+stamp(times[0])+'   B '+stamp(times[1]);
        pictures();
        slider.max=line.points.length-1;
        slider.value=index;
        ui('prev').disabled=index===0;
        ui('next').disabled=index>=line.points.length-1;
        ui('out').disabled=zoom===1;
        ui('in').disabled=zoom>=64 || zoom*2>=line.points.length;
        ui('fit').textContent=zoom===1?'Fit':zoom+'× · Fit';
        plots.forEach(paint);
        slider.setAttribute('aria-valuetext',plots[0].canvas.getAttribute('aria-valuetext')??plots[0].value.textContent);
    }
    function guide() {
        if (selected?.state==='unlinked') return selected.reason+'. The player stays on its current picture.';
        if (selected?.state==='outside') return 'Outside the preview range. The player stays on its current picture.';
        if (selected?.state==='nearest') return 'The player shows the nearest available preview. The selected measurement keeps its own time.';
        const other=secondary();
        return other?.variant?other.common+' common A readings across both traces. Pictures and clock B show B'+
            (variants.active+1)+'. The second trace uses the same A clock and vertical scale.':hint;
    }
    function compareChoices(){
        second.replaceChildren(new Option('Single graph',''));
        comparisons=[];
        variants?.slots.forEach((slot,i)=>{
            const line=slot && variantCurve(primary(),slot,variants.score);
            if (!line) return;
            const title='B'+(i+1)+' · '+line.name+' vs A';
            comparisons.push({...line,variant:title});
            second.add(new Option(title,title));
        });
        for (const line of series) if (line!==primary()) {
            comparisons.push(line);
            second.add(new Option(label(line),label(line)));
        }
        if (lastSecond && [...second.options].some(o=>o.value===lastSecond)) second.value=lastSecond;
    }
    function refresh() {
        drag=null;
        if (selected?.line && selected.line!==primary() && selected.line!==secondary()) releaseTrace();
        // Looking at the other deck must neither move the cursor nor display
        // the hidden deck's time there. Keep only its clock until a new seek.
        const time=selected || hiddenTime;
        if (time && !time.line) {
            const visible=[primary(),secondary()].filter(independent);
            selected=visible.some(line=>line.side===time.side)?time:null;
            hiddenTime=!selected && visible.length?time:null;
        }
        help.textContent=guide();
        host.replaceChildren();
        plots=[makePlot(primary())];
        if(second.value)plots.push(makePlot(secondary()));
        host.classList.toggle('gx-parallel',!!secondary()?.variant);
        if (secondary()?.variant) {
            plots[0].title.textContent='B'+(variants.active+1)+' · '+primary().name+' vs A'+units(primary());
            plots[1].title.textContent=secondary().variant+units(secondary());
            for (const plot of plots) plot.canvas.setAttribute('aria-label',plot.title.textContent+' over time');
        }
        lastMetric=metric.value;lastSecond=second.value;
        const picture=primary().pictureMetric ? primary() : secondary();
        if (picture?.pictureMetric) pictureChoice={side:picture.side,metric:picture.pictureMetric};
        const last=primary().points.length-1;
        // A shorter chart cannot inherit a zoom its own controls disallow.
        while (zoom>1 && zoom>last) zoom/=2;
        bounds=ranges.get(metric.value);
        if (!bounds || bounds.length!==last+1) {
            bounds={first:0,last,length:last+1,low:'',high:''};
            ranges.set(metric.value,bounds);
        }
        floor.value=bounds.low;ceiling.value=bounds.high;
        ui('min-label').textContent='Minimum'+units(primary());
        ui('max-label').textContent='Maximum'+units(primary());
        sceneChoices();
        analyze();
    }
    // Use the waveform's own bin centers, including a shorter final bin.
    // A tied peak belongs to the earliest bin, then the first channel.
    function samplePeak(lines,side,reportedDb) {
        let peak,level=0;
        for (const line of lines) {
            if (line.side!==side || !line.waveform) continue;
            for (const [index,{timeUs,min,value}] of line.points.entries()) {
                if (!Number.isSafeInteger(timeUs) || (index && timeUs<=line.points[index-1].timeUs) ||
                    !Number.isFinite(min) || !Number.isFinite(value) || min>value) return;
                const magnitude=Math.max(-min,value);
                if (magnitude>level || (magnitude===level && timeUs<peak?.timeUs)) {
                    peak={line,index,timeUs};
                    level=magnitude;
                }
            }
        }
        // Check the plotted amplitude at the precision displayed in the report.
        if (peak && Number((20*Math.log10(level)).toFixed(2))===reportedDb) return peak;
    }
    function openAt(side,samplePeakDb) {
        if(!read())return;
        const lines=samplePeakDb==null?undefined:measurements();
        const peak=lines && samplePeak(lines,side,samplePeakDb);
        if (lines && !peak) return;
        if (!peak) stop();
        series=collect(read(),lines);
        variants=alternatives?.();
        if(!series.length)return;
        const tab=document.querySelector('.selector [aria-selected=true]')?.id;
        const preferred={'tab-vmaf':'VMAF','tab-sync':'Relative A/V drift','tab-audio':'Audio',
            'tab-streams':series.some(s=>s.name.startsWith('Bitrate ·'))?'Bitrate ·':'Sample intervals','tab-picture':'Picture activity','tab-cadence':'Video offset'}[tab]||'Hash distance';
        metric.replaceChildren();
        for(const line of series) {
            metric.add(new Option(label(line),label(line)));
        }
        if (side==null && read().pairs.length && !matched && moment[0]==null) side=1;
        const choice=peak?.line || series.find(s=>s.side===side && (side?s.pictureMetric==='luma':s.pairKey==='distance'))||
            series.find(s=>tab===lastTab && label(s)===lastMetric)||
            series.find(s=>s.name.startsWith(preferred))||series[0];
        metric.value=label(choice);
        compareChoices();
        lastTab=tab;
        dialog.showModal();
        dialog.scrollTop=0;
        refresh();
        if (peak) {
            inspect(peak.line,peak.index);
            help.textContent='Sample peak '+samplePeakDb+' dBFS · The cursor marks the center of the bin containing the peak. '+help.textContent;
            plots[0].canvas.focus();
        }
        return true;
    }
    open.onclick=()=>openAt();
    metric.onchange=()=>{compareChoices();refresh();};
    second.onchange=refresh;
    ui('prev').onclick=()=>inspect(primary(),Number(slider.value)-1);
    ui('next').onclick=()=>inspect(primary(),Number(slider.value)+1);
    slider.oninput=()=>inspect(primary(),Number(slider.value));
    ui('fit').onclick=()=>{zoom=1;draw();};
    ui('out').onclick=()=>{zoom=Math.max(1,zoom/2);draw();};
    ui('in').onclick=()=>{zoom=Math.min(64,zoom*2);draw();};
    function plotMode(enabled) {
        dialog.classList.toggle('gx-focus',enabled);
        ui('focus').setAttribute('aria-pressed',String(enabled));
        ui('focus').textContent=enabled?'Controls':'Plots only';
        dialog.scrollTop=0;
    }
    ui('focus').onclick=()=>plotMode(!dialog.classList.contains('gx-focus'));
    ui('close').onclick=()=>dialog.close();
    dialog.onclose=()=>{
        plotMode(false);
        ui('export').onclick=ui('longest').onclick=null;
        ui('events').replaceChildren();
        releaseTrace();
        plots=[];series=[];comparisons=[];events=[];cues=[];bands=[];drag=variants=pairIds=null;
        host.replaceChildren();
        for (const thumb of thumbs) thumb.width=0;
    };
    new ResizeObserver(()=>requestAnimationFrame(draw)).observe(host);
    return {
        openAt,
        pictureChoice:()=>pictureChoice,
        track(a,b,paired=true){
            if (!dialog.open) selected=hiddenTime=null;
            moment=[a,b];matched=paired;open.disabled=false;
        },
        clear(){
            selected=hiddenTime=null;
            if(dialog.open)dialog.close();
            open.disabled=true;moment=[null,null];matched=false;
            lastMetric=lastSecond=lastTab='';pictureChoice=null;zoom=1;
            ranges.clear();
            ui('range').open=false;
        }
    };
}

// BEGIN TRACK BITRATES
// A closed Matroska / WebM recording can have a complete segment clock but
// no useful BPS tags. Count actual packet payloads, excluding EBML and Block
// headers. Never scan inside compressed media to guess where a block starts.
async function matroskaLayers(file,signal,read,check) {
    check(file.size<=64*1024*1024);
    let base=0, page, budget=150000;
    // Keep one small page per tape. The largest value read from a field is
    // the 64-byte codec ID. Larger payloads are skipped by their declared size.
    async function* fields(start,end) {
        while (start<end) {
            signal?.throwIfAborted();
            check(--budget>=0);
            if (!page || start<base || start+Math.min(80,end-start)>base+page.byteLength) {
                base=start;
                page=await read(base,Math.min(256*1024,file.size-base));
            }
            let p=start-base;
            function vint(id) {
                const n=Math.clz32(page.getUint8(p))-23;
                check(n<=(id?4:8) && p+n<=end-base);
                let x=page.getUint8(p++) & (id?255:255>>n);
                for (let i=1;i<n;i++) x=x*256+page.getUint8(p++);
                check(id || (Number.isSafeInteger(x) && x!==2**(7*n)-1));
                return x;
            }
            const id=vint(true), size=vint(false), at=base+p;
            check(size<=end-at);
            // Read scalar values before iterating into any children. The
            // next page may replace their backing buffer.
            const uint=()=>{
                check(size>=1 && size<=8);
                let x=0;
                for (let i=0;i<size;i++) x=x*256+page.getUint8(p+i);
                check(Number.isSafeInteger(x));
                return x;
            };
            const text=()=>{
                check(size>=1 && size<=64);
                const s=String.fromCharCode(...new Uint8Array(page.buffer,p,size)).replace(/\0+$/,'');
                check(/^[A-Za-z0-9_./+-]+$/.test(s));
                return s;
            };
            const number=()=>size===8?page.getFloat64(p):size===4?page.getFloat32(p):NaN;
            const block=()=>{
                const first=p, track=vint(false);
                // Track number, signed two-byte timecode and one flags byte.
                // Leave laced packets out of scope rather than count lace headers as media.
                check(p+3<first+size && !(page.getUint8(p+2)&6));
                return {track,bytes:size-(p-first)-3};
            };
            start=at+size;
            yield {id,children:()=>fields(at,at+size),uint,text,number,block};
        }
    }
    const rows=new Map();
    const names={V_MPEG4_ISO_AVC:'H.264',V_MPEGH_ISO_HEVC:'HEVC',A_AAC:'AAC',A_OPUS:'Opus',
        V_VP8:'VP8',V_VP9:'VP9',V_AV1:'AV1',A_VORBIS:'Vorbis',S_TEXT_UTF8:'UTF-8'};
    async function entry(e) {
        let track,type,codec;
        for await (const v of e.children()) {
            if (v.id===0xd7) { check(track===undefined); track=v.uint(); }
            if (v.id===0x83) { check(type===undefined); type=v.uint(); }
            if (v.id===0x86) { check(!codec); codec=v.text(); }
            check(v.id!==0x6d80); // Compression or encryption changes packet sizes.
        }
        check(track>0 && !rows.has(track) && rows.size<32 && type>0 && codec);
        const kind=type===1?'video':type===2?'audio':type===17?'text':'other';
        const key=codec.replaceAll('/','_');
        rows.set(track,{track,kind,codec:Object.hasOwn(names,key)?names[key]:codec,bytes:0});
    }
    function addPacket(e) {
        const {track,bytes}=e.block();
        check(rows.has(track));
        rows.get(track).bytes+=bytes;
    }
    let format, segment=false, info=false, tracks=false, clusters=0, scale, ticks;
    for await (const top of fields(0,file.size)) {
        if (top.id===0x1a45dfa3) {
            check(!format && !segment);
            for await (const e of top.children()) if (e.id===0x4282) {
                check(!format);
                format=e.text();
            }
            check(format==='webm' || format==='matroska');
        } else if (top.id===0x18538067) {
            check(format && !segment);
            segment=true;
            for await (const e of top.children()) {
                if (e.id===0x1549a966) {
                    check(!info);
                    info=true;
                    for await (const v of e.children()) {
                        if (v.id===0x2ad7b1) { check(scale===undefined); scale=v.uint(); }
                        if (v.id===0x4489) { check(ticks===undefined); ticks=v.number(); }
                    }
                } else if (e.id===0x1654ae6b) {
                    check(!tracks);
                    tracks=true;
                    for await (const v of e.children()) if (v.id===0xae) await entry(v);
                } else if (e.id===0x1f43b675) {
                    check(tracks);
                    clusters++;
                    for await (const v of e.children()) {
                        if (v.id===0xa3) addPacket(v);
                        else if (v.id===0xa0) {
                            let seen=false;
                            for await (const item of v.children()) if (item.id===0xa1) {
                                check(!seen);
                                addPacket(item);
                                seen=true;
                            }
                            check(seen);
                        } else check(v.id!==0xaf); // EncryptedBlock
                    }
                }
            }
        } else check(top.id===0xec || top.id===0xbf);
    }
    const duration=ticks*(scale??1e6)/1e9;
    check(info && clusters>0 && rows.size>0 && duration>0 && Number.isFinite(duration));
    return [...rows.values()].map(row=>{
        const bps=8*row.bytes/duration;
        check(row.bytes>0 && Number.isFinite(bps));
        return {...row,basis:'segment',duration,bps};
    });
}

// QuickTime v2 stores a double after the old 16.16 field. The latter
// contains a placeholder (often 1 Hz), even in a fully indexed movie.
function audioEntryRate(entry) {
    const version=entry.getUint16(8);
    if (version>2 || (version===2 && entry.byteLength<64)) return;
    const hz=version===2?entry.getFloat64(32):entry.getUint32(24)/65536;
    if (hz>=1 && hz<=768000) return hz;
}
// Some MP4 muxers halve a rate that cannot fit into 16.16. Withhold
// that field until the AAC configuration corroborates the media clock.
function halfRateAAC(entry,codec,hz,scale) {
    return codec==='mp4a' && entry.getUint16(8)===0 &&
        (scale===88200 || scale===96000) && hz*2===scale;
}

// Inspect only local box headers and a bounded movie index. A track's full
// encoded sample payload includes priming, even when an edit hides it on play.
// Decline the whole measurement if any track cannot be accounted for.
export async function trackBitrates(file,signal,details=false,history=false,onAudio,onMissingMedia) {
    function check(ok) { if (!ok) throw new RangeError('Unsupported movie index'); }
    async function read(start,length) {
        signal?.throwIfAborted();
        const bytes=await file.slice(start,start+length).arrayBuffer();
        signal?.throwIfAborted();
        check(bytes.byteLength===length);
        return new DataView(bytes);
    }
    const code=(v,i)=>String.fromCharCode(v.getUint8(i),v.getUint8(i+1),v.getUint8(i+2),v.getUint8(i+3));
    function wide(v,i) {
        const n=Number(v.getBigUint64(i));
        check(Number.isSafeInteger(n));
        return n;
    }
    let boxBudget=4096;
    function boxes(v,start=0) {
        const result=[];
        for (let i=start;i<v.byteLength;) {
            check(--boxBudget>=0);
            const size=v.getUint32(i), header=size===1?16:8, length=size===1?wide(v,i+8):size;
            check(length>=header && length<=v.byteLength-i);
            result.push({type:code(v,i+4),data:new DataView(v.buffer,v.byteOffset+i+header,length-header)});
            i+=length;
        }
        return result;
    }
    function one(list,type) {
        const hits=list.filter(b=>b.type===type);
        check(hits.length===1);
        return hits[0].data;
    }
    function entries(v,stride,limit) {
        const n=v.getUint32(4);
        check(!v.getUint32(0) && n && n<=limit && v.byteLength===8+n*stride);
        return n;
    }
    // Exactly one normal-speed edit, optionally preceded by an empty edit.
    // Start and duration use movie ticks. Media uses the track's own ticks.
    function editClock(trak,strict=true) {
        if (!trak.some(b=>b.type==='edts')) return;
        const list=one(boxes(one(trak,'edts')),'elst');
        const v=list.getUint8(0), n=list.getUint32(4), stride=v?20:12;
        if (strict && (list.getUint32(0)&0xffffff)) return null;
        if (v>1 || ![1,2].includes(n) || list.byteLength!==8+n*stride) return null;
        let start=0;
        for (let i=0;i<n;i++) {
            const p=8+i*stride, duration=v?wide(list,p):list.getUint32(p);
            const media=v?Number(list.getBigInt64(p+8)):list.getInt32(p+4);
            if (!duration || list.getUint32(p+stride-4)!==65536) return null;
            if (i===n-1) return media<0?null:{start,duration,media};
            if (media!==-1) return null;
            start=duration;
        }
    }
    // Export checks use the movie timeline. A track's raw media duration
    // includes priming and can hide a leading gap.
    function presentation(trak,table,movieHz,hz,ticks,kind,times,count) {
        if (table.some(b=>b.type==='ctts')) return;
        const edit=editClock(trak,false);
        if (edit===null) return;
        let start=0, span=ticks/hz;
        if (edit) {
            const {media,duration}=edit;
            if (media>=ticks || duration-1>(ticks-media)/hz*movieHz) return;
            if (kind==='text' && (media || Math.abs(duration-ticks/hz*movieHz)>1)) return;
            start=edit.start/movieHz;
            span=duration/movieHz;
        }
        const us=t=>Math.round(t*1e6);
        if (!Number.isSafeInteger(us(start+span))) return;
        const clock={start:us(start),end:us(start+span)};
        // Time samples including clears. Never read the text itself.
        if (kind==='text' && count<=16000) {
            const samples=[];
            let tick=0;
            for (let i=8;i<times.byteLength;i+=8) {
                const delta=times.getUint32(i+4);
                for (let n=times.getUint32(i);n;n--) {
                    samples.push(us(start+tick/hz));
                    tick+=delta;
                }
            }
            clock.samples=samples;
        }
        return clock;
    }
    // Walk the intersections of decoding and composition runs. Even hours
    // of fixed-size PCM need no per-sample timestamp or byte arrays.
    function* spans(times,ctts,count) {
        let dts=0,first=0,left=ctts?0:count,offset=0,at=8;
        for (let i=8;i<times.byteLength;i+=8) {
            const delta=times.getUint32(i+4);
            for (let remaining=times.getUint32(i);remaining;) {
                if (!left) {
                    left=ctts.getUint32(at);
                    check(left && left<=count-first);
                    offset=ctts.getUint8(0)?ctts.getInt32(at+4):ctts.getUint32(at+4);
                    at+=8;
                }
                const n=Math.min(remaining,left);
                yield {first,n,delta,pts:dts+offset};
                remaining-=n;
                left-=n;
                first+=n;
                dts+=n*delta;
            }
        }
        check(!left && (!ctts || at===ctts.byteLength));
    }
    let reorderBudget=500000;
    function fullReorderedSpan(trak,table,movieHz,hz,times,count,elapsed,ticks) {
        const frame=times.getUint32(12);
        check(Number.isSafeInteger(elapsed) && ticks-elapsed===frame &&
            count<=reorderBudget && !table.some(b=>b.type==='cslg'));
        const ctts=one(table,'ctts');
        entries(ctts,8,count); // Unsigned offsets used by the regular FFmpeg MP4 muxer.
        const edit=editClock(trak);
        // Movie ticks may truncate or round a fractional media duration.
        check(edit && !edit.start && Number.isSafeInteger(edit.media+elapsed) &&
            BigInt(frame)*BigInt(movieHz)>BigInt(hz) && BigInt(edit.duration)*BigInt(hz)>BigInt(elapsed)*BigInt(movieHz)-BigInt(hz) &&
            BigInt(edit.duration)*BigInt(hz)<BigInt(elapsed)*BigInt(movieHz)+BigInt(hz));

        // The full edit must contain every frame position exactly once.
        // The first decoded frame starts the edit and a later run moves back in PTS.
        reorderBudget-=count;
        const seen=new Uint8Array(count);
        let next=0,reordered=false;
        for (const {first,n,delta,pts} of spans(times,ctts,count)) {
            const slot=(pts-edit.media)/frame;
            check(delta===frame && Number.isSafeInteger(pts) && Number.isInteger(slot) &&
                slot>=0 && slot+n<=count && (first!==0 || slot===0));
            if (slot<next) reordered=true;
            next=slot+n;
            for (let i=slot;i<next;i++) {
                check(!seen[i]);
                seen[i]=1;
            }
        }
        check(reordered);
    }
    // The existing sample and index limits bound variable-size work.
    // Bound the entire file's retained history, including leading gaps.
    let binBudget=262144,workBudget=1000000;
    function payloadHistory(trak,table,movieHz,hz,ticks,times,sizes,fixed,count) {
        const edit=editClock(trak);
        check(edit!==null && !table.some(b=>b.type==='cslg'));
        let ctts,lo=0,hi=ticks;
        if (table.some(b=>b.type==='ctts')) {
            ctts=one(table,'ctts');
            const runs=ctts.getUint32(4);
            check([0,0x1000000].includes(ctts.getUint32(0)) && runs && runs<=Math.min(count,500000) &&
                ctts.byteLength===8+8*runs);
            lo=Infinity;
            hi=-Infinity;
            for (const {pts,n,delta} of spans(times,ctts,count)) {
                lo=Math.min(lo,pts);
                hi=Math.max(hi,pts+n*delta);
            }
            // A shifted composition origin is normal for reordered video.
            // Withhold the chart if its total span cannot be verified.
            check(Number.isSafeInteger(hi) && hi-lo===ticks);
        }
        const base=edit?movieHz:hz;
        const {start,media,duration}=edit??{start:lo,media:lo,duration:ticks};
        check(start>=0 && Number.isSafeInteger(media) && media>=lo && media<hi &&
            duration-1<=(hi-media)/hz*base);
        const startUs=Math.round(start*1e6/base),endUs=Math.round((start+duration)*1e6/base);
        const stepUs=250000,length=Math.ceil(endUs/stepUs);
        check(endUs>startUs && length<=binBudget);
        binBudget-=length;
        const bytes=Array(length).fill(0);
        // Keep fractional movie edits exact at quarter-second boundaries.
        // floor((4*t + phase)/hz) needs only the integer part of phase.
        const phase=Number(BigInt(start)*BigInt(4*hz)/BigInt(base));
        const limit=Number((BigInt(duration)*BigInt(hz)+BigInt(base-1))/BigInt(base));
        let measured=false;
        for (const {first,n,delta,pts} of spans(times,ctts,count)) {
            const t=pts-media;
            // Clip by sample start. Priming remains in the full-track average.
            if (t>=limit || t+(n-1)*delta<0) continue;
            let j=t<0?Math.ceil(-t/delta):0;
            const stop=delta?Math.min(n,Math.ceil((limit-t)/delta)):n;
            while (j<stop) {
                check(--workBudget>=0);
                const clock=4*(t+j*delta)+phase,bin=Math.floor(clock/hz);
                check(bin>=0 && bin<length);
                const take=delta?Math.min(stop-j,Math.ceil(((bin+1)*hz-clock)/(4*delta))):stop-j;
                if (fixed) bytes[bin]+=fixed*take;
                else for (let k=first+j;k<first+j+take;k++) bytes[bin]+=sizes.getUint32(12+4*k);
                measured=true;
                j+=take;
            }
        }
        check(measured);
        return {startUs,endUs,stepUs,bytes};
    }
    try {
        signal?.throwIfAborted();
        check(file instanceof Blob && Number.isSafeInteger(file.size));
        let index,container="MP4 / MOV";
        const payloads=[],chunks=[],ids=new Set(),results=[],audio=[],histories=[];
        for (let i=0,n=0;i<file.size;n++) {
            check(n<96 && file.size-i>=8);
            const head=await read(i,8), size=head.getUint32(0), type=code(head,4);
            if (!i && size===0x1a45dfa3 && !details) return await matroskaLayers(file,signal,read,check);
            const header=size===1?16:8, length=size===1?wide(await read(i+8,8),0):size;
            check(length>=header && length<=file.size-i && type!=='moof' && type!=='mfra');
            if (details && type==='ftyp' && length>=header+8) {
                const major=code(await read(i+header,4),0);
                container=major==='qt  '?'QuickTime MOV':'MP4 · '+major.replace(/[^a-z0-9 ]/ig,'').trim();
            }
            if (type==='mdat') payloads.push({start:i+header,end:i+length});
            if (type==='moov') {
                check(!index && length<=8*1024*1024);
                index=await read(i+header,length-header);
            }
            i+=length;
        }
        check(index && payloads.length);
        const movie=boxes(index), tracks=movie.filter(b=>b.type==='trak');
        check(tracks.length && tracks.length<=32 && !movie.some(b=>b.type==='mvex'));
        const mvhd=one(movie,'mvhd');
        check(mvhd.getUint8(0)<=1 && mvhd.byteLength>=(mvhd.getUint8(0)?112:100) &&
            mvhd.getUint32(mvhd.getUint8(0)?20:12));
        let variableBudget=500000,runBudget=100000;
        for (const {data} of tracks) {
            signal?.throwIfAborted();
            const trak=boxes(data), tkhd=one(trak,'tkhd'), track=tkhd.getUint32(tkhd.getUint8(0)?20:12);
            check(tkhd.getUint8(0)<=1 && tkhd.byteLength>=(tkhd.getUint8(0)?96:84) && track && !ids.has(track));
            ids.add(track);
            const media=boxes(one(trak,'mdia')), handler=one(media,'hdlr'), type=code(handler,8);
            check(handler.byteLength>=24 && !handler.getUint32(0) && /^[ -~]{4}$/.test(type));
            const kind=type==='vide'?'video':type==='soun'?'audio':
                ['sbtl','subt','text','clcp'].includes(type)?'text':'other';
            const info=boxes(one(media,'minf')), table=boxes(one(info,'stbl'));
            const ref=one(boxes(one(info,'dinf')),'dref'), desc=one(table,'stsd');
            check(ref.byteLength===20 && !ref.getUint32(0) && ref.getUint32(4)===1 &&
                one(boxes(ref,8),'url ').getUint32(0)===1);
            const formats=boxes(desc,8);
            check(!desc.getUint32(0) && desc.getUint32(4)===1 && formats.length===1 &&
                formats[0].data.getUint16(6)===1 && !table.some(b=>b.type==='stz2'));
            const codec=formats[0].type;
            check(/^[ -~]{4}$/.test(codec) && !['encv','enca'].includes(codec));
            check(formats[0].data.byteLength>=(kind==='video'?78:kind==='audio'?28:8));
            const sizes=one(table,'stsz'), fixed=sizes.getUint32(4), count=sizes.getUint32(8);
            check(!sizes.getUint32(0) && count && sizes.byteLength===12+(fixed?0:count*4));
            if (!fixed) { variableBudget-=count; check(variableBudget>=0); }
            const mdhd=one(media,'mdhd'), version=mdhd.getUint8(0);
            const hz=mdhd.getUint32(version?20:12);
            let ticks=version?wide(mdhd,24):mdhd.getUint32(16);
            check(version<=1 && mdhd.byteLength>=(version?36:24) && hz && ticks && (version || ticks!==0xffffffff));
            const times=one(table,'stts'), runs=entries(times,8,Math.min(count,runBudget));
            runBudget-=runs;
            let samples=0,elapsed=0;
            for (let i=0;i<runs;i++) {
                const n=times.getUint32(8+8*i), delta=times.getUint32(12+8*i);
                check(n && (delta || kind==='text'));
                samples+=n;
                elapsed+=n*delta;
            }
            check(samples===count);
            if (elapsed!==ticks) {
                check(details!=='export' && !onAudio && kind==='video' && codec==='avc1');
                fullReorderedSpan(trak,table,mvhd.getUint32(mvhd.getUint8(0)?20:12),hz,times,count,elapsed,ticks);
                ticks=elapsed;
            }

            // Check each sample's storage against real local media extents.
            // PCM may have millions of fixed-size samples. Sum these per chunk.
            const offsets=table.filter(b=>b.type==='co64' || b.type==='stco');
            check(offsets.length===1);
            const stride=offsets[0].type==='co64'?8:4, positions=offsets[0].data;
            const total=entries(positions,stride,Math.min(count,65536-chunks.length));
            const layout=one(table,'stsc'), changes=entries(layout,12,total);
            let pos=0,bytes=0,run=0,next=1,amount=0;
            for (let i=1;i<=total;i++) {
                if (i===next) {
                    check(layout.getUint32(8+run*12)===i && layout.getUint32(16+run*12)===1);
                    amount=layout.getUint32(12+run*12);
                    next=++run<changes?layout.getUint32(8+run*12):total+1;
                    check(amount && next>i && next<=total+1);
                }
                check(pos+amount<=count);
                const at=8+(i-1)*stride, start=stride===8?wide(positions,at):positions.getUint32(at);
                let length=amount*fixed;
                if (!fixed) for (let j=pos;j<pos+amount;j++) {
                    const size=sizes.getUint32(12+j*4);
                    check(size);
                    length+=size;
                }
                // Keep readable header descriptions separate from file completeness.
                if (length>file.size-start) onMissingMedia?.();
                check(length<=file.size-start);
                chunks.push({start,end:start+length});
                pos+=amount;
                bytes+=length;
            }
            check(pos===count && run===changes && Number.isSafeInteger(bytes));
            const duration=ticks/hz, bps=bytes*8/duration;
            const row={kind,codec,track,bytes,bps,duration};
            if (details && kind==='video') {
                const entry=formats[0].data, start=tkhd.getUint8(0)?52:40;
                // A portrait camera file may store landscape pixels and a
                // quarter-turn display matrix. Keep the coded size available.
                const turn=!tkhd.getInt32(start) && !tkhd.getInt32(start+16) &&
                    Math.abs(tkhd.getInt32(start+4))===65536 && Math.abs(tkhd.getInt32(start+12))===65536;
                const w=entry.getUint16(24), h=entry.getUint16(26);
                Object.assign(row,{container,width:turn?h:w,height:turn?w:h,
                    coded:turn?w+'×'+h:'',fps:count/duration,timing:'track average'});
                const version=mvhd.getUint8(0);
                const total=version?wide(mvhd,24):mvhd.getUint32(16);
                if(total && (version || total!==0xffffffff)) row.seconds=total/mvhd.getUint32(version?20:12);
            }
            if (details && kind==='audio') {
                const entry=formats[0].data, rate=audioEntryRate(entry);
                if (rate && !halfRateAAC(entry,codec,rate,hz)) row.hz=rate;
            }
            if (details==='export' && (kind==='audio' || kind==='text')) {
                try {
                    row.presentation=presentation(trak,table,mvhd.getUint32(mvhd.getUint8(0)?20:12),
                        hz,ticks,kind,times,count);
                } catch { /* Unreadable edit list. Leave timing unverified. */ }
            }
            if (history) histories.push(()=>{
                row.history=payloadHistory(trak,table,mvhd.getUint32(mvhd.getUint8(0)?20:12),
                    hz,ticks,times,sizes,fixed,count);
            });
            if (onAudio && kind==='audio') audio.push({row,entry:formats[0].data,sizes,fixed,count,hz,ticks,
                times,trak,table,mvhd,chunks:chunks.slice(-total),getEdit:()=>editClock(trak)});
            results.push(row);
        }
        let region=0,last=0;
        for (const {start,end} of chunks.sort((a,b)=>a.start-b.start)) {
            while (region<payloads.length && start>=payloads[region].end) region++;
            const present=region<payloads.length && start>=payloads[region].start && end<=payloads[region].end;
            if (!present) onMissingMedia?.();
            check(start>=last && present);
            last=end;
        }
        for (const measure of histories) {
            signal?.throwIfAborted();
            try { measure(); } catch { /* Keep the average without an unverified timeline. */ }
        }
        // Only expose audio sample tables once every chunk is accounted for.
        for (const sampleTable of audio) onAudio(sampleTable);
        return results;
    } catch {
        signal?.throwIfAborted();
        return [];
    }
}
// END TRACK BITRATES

// Header descriptions for the deck only. QuickTime timecode, multiple audio
// tracks, and fragmented recordings can be useful here without a verified
// sample map. Never use these descriptions as an encoding or scoring input.
async function isoDeckInfo(file,signal) {
    let budget=1024*1024, atoms=1024, topLevel=192;
    const check=ok=>{if (!ok) throw new RangeError('Unsupported movie header');};
    const code=(v,i)=>String.fromCharCode(v.getUint8(i),v.getUint8(i+1),v.getUint8(i+2),v.getUint8(i+3));
    async function read(box,length=box.end-box.start,offset=0) {
        signal?.throwIfAborted();
        const start=box.start+offset;
        check(length>=0 && length<=box.end-start && (budget-=length)>=0);
        const bytes=await file.slice(start,start+length).arrayBuffer();
        signal?.throwIfAborted();
        check(bytes.byteLength===length);
        return new DataView(bytes);
    }
    // Seek over mdat, padding and sample tables, including a large moov at
    // the end of a finalized recording. No allocation follows a declared size.
    async function* boxes(parent,skip=0) {
        for (let p=parent.start+skip;p<parent.end;) {
            check(--atoms>=0);
            const box={start:p,end:parent.end}, head=await read(box,8);
            let size=head.getUint32(0), header=8;
            if (size===1) {
                size=Number((await read(box,8,8)).getBigUint64(0));
                header=16;
            } else if (!size) size=parent.end-p;
            check(Number.isSafeInteger(size) && size>=header && size<=parent.end-p);
            yield {type:code(head,4),start:p+header,end:p+size};
            p+=size;
        }
    }
    async function children(box,skip=0) {
        const list=new Map();
        for await (const child of boxes(box,skip)) {
            if (!list.has(child.type)) list.set(child.type,[]);
            list.get(child.type).push(child);
        }
        return list;
    }
    function one(list,type) {
        const hits=list.get(type);
        check(hits?.length===1);
        return hits[0];
    }
    async function clock(box) {
        const v=await read(box,Math.min(32,box.end-box.start)), version=v.getUint8(0);
        check(version<=1);
        const hz=v.getUint32(version?20:12);
        const ticks=version?Number(v.getBigUint64(24)):v.getUint32(16);
        return {hz,ticks:Number.isSafeInteger(ticks) && (version || ticks!==0xffffffff)?ticks:0};
    }
    async function picture(entry,row) {
        const config=await children(entry,78);
        if (config.has('colr')) {
            const box=one(config,'colr'), v=await read(box,Math.min(11,box.end-box.start));
            const type=code(v,0);
            if (type==='nclc' || type==='nclx') {
                const tags=[4,6,8].map(i=>v.getUint16(i)).join('/');
                const space=({'1/1/1':'BT.709','9/16/9':'BT.2020 PQ','9/18/9':'BT.2020 HLG',
                    '6/6/6':'SMPTE 170M'})[tags] || 'CICP '+tags;
                row.color=space+(type==='nclx'?(v.getUint8(10)&128?' full range':' limited range'):'');
            }
        }
        if (config.has('avcC')) {
            const box=one(config,'avcC'), size=box.end-box.start;
            const v=await read(box,size<=4096?size:7);
            check(v.byteLength>=7 && v.getUint8(0)===1);
            const profile=v.getUint8(1);
            row.profile=({66:'Baseline',77:'Main',88:'Extended',100:'High',110:'High 10',
                122:'High 4:2:2',244:'High 4:4:4 Predictive'})[profile];
            // Read only the explicit avcC extension on simple High-family
            // deliveries. A profile name alone cannot establish sample depth.
            if (![100,110,122,244].includes(profile) || v.byteLength<21 ||
                v.getUint8(4)!==0xff || v.getUint8(5)!==0xe1) return;
            const sps=v.getUint16(6), p=8+sps;
            if (sps<4 || p+8>size || v.getUint8(8)!==0x67 || v.getUint8(9)!==profile ||
                v.getUint8(p)!==1) return;
            const pps=v.getUint16(p+1), ext=p+3+pps;
            if (!pps || ext+4!==size || v.getUint8(p+3)!==0x68 || v.getUint8(ext+3)!==0) return;
            const chroma=v.getUint8(ext), luma=v.getUint8(ext+1);
            // Check the reserved bits and require equal luma and chroma depth.
            const expectedChroma=profile===244?0xff:profile===122?0xfe:0xfd;
            if (chroma!==expectedChroma || luma!==v.getUint8(ext+2) ||
                !(luma===0xf8 || (profile!==100 && luma===0xfa))) return;
            row.depth=8+(luma&7);
        } else if (config.has('hvcC')) {
            const v=await read(one(config,'hvcC'),23);
            check(v.getUint8(0)===1);
            row.profile=({1:'Main',2:'Main 10',3:'Main Still Picture'})[v.getUint8(1)&31];
            if ((v.getUint8(17)&7)===(v.getUint8(18)&7)) row.depth=8+(v.getUint8(17)&7);
        } else if (config.has('av1C')) {
            const v=await read(one(config,'av1C'),4);
            check(v.getUint8(0)===129);
            row.profile=['Main','High','Professional'][v.getUint8(1)>>5];
            row.depth=v.getUint8(2)&64?(v.getUint8(2)&32?12:10):8;
        }
    }
    async function sound(entry,row,scale) {
        const v=await read(entry,Math.min(64,entry.end-entry.start)), version=v.getUint16(8);
        check(version<=2);
        const hz=audioEntryRate(v), half=halfRateAAC(v,row.codec,hz,scale);
        const channels=version===2?v.getUint32(40):v.getUint16(16);
        if (hz && !half) row.hz=hz;
        if (row.codec!=='mp4a') {
            if (channels && channels<=256) row.channels=channels;
            return;
        }
        // A QuickTime mp4a entry may say stereo even for mono audio.
        // Use a recognized AudioSpecificConfig instead of that placeholder.
        let config=await children(entry,[28,44,64][version]);
        if (config.has('wave')) config=await children(one(config,'wave'));
        const esds=one(config,'esds');
        check(esds.end-esds.start<=4096);
        function descriptor(view,offset,tag) {
            check(view.getUint8(offset++)===tag);
            let size=0;
            for (let i=0;i<4;i++) {
                const byte=view.getUint8(offset++);
                size=size*128+(byte&127);
                if (!(byte&128)) {
                    check(size && size<=view.byteLength-offset);
                    return new DataView(view.buffer,view.byteOffset+offset,size);
                }
            }
            throw new RangeError();
        }
        const es=descriptor(await read(esds),4,3);
        check(!(es.getUint8(2)&224));
        const decoder=descriptor(es,3,4);
        check(decoder.getUint8(0)===0x40);
        const bits=descriptor(decoder,13,5).getUint16(0);
        const rate=[96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350][bits>>7&15];
        check(bits>>11===2 && rate && (half?rate===scale:!row.hz || row.hz===rate));
        row.profile='AAC-LC';
        row.hz=rate;
        row.channels=[undefined,1,2,3,4,5,6,8][bits>>3&15];
    }
    async function timing(table,row,hz,ticks) {
        if (!hz || !ticks) return;
        const box=one(table,'stts'), head=await read(box,8), runs=head.getUint32(4);
        check(!head.getUint32(0) && runs && runs<=16384 && box.end-box.start===8+8*runs);
        const times=await read(box,8*runs,8);
        let count=0,elapsed=0;
        for (let i=0;i<8*runs;i+=8) {
            const n=times.getUint32(i), delta=times.getUint32(i+4);
            check(n && delta);
            count+=n;
            elapsed+=n*delta;
        }
        check(elapsed===ticks);
        if (table.has('stsz')) check((await read(one(table,'stsz'),12)).getUint32(8)===count);
        const fps=count*hz/ticks;
        if (fps<=1000) Object.assign(row,{count,fps,timing:'track average'});
    }
    // A muxer can put each track in a separate moof, audio first. Look
    // only as far as the first fragment for this track. Skip media by size
    // and share the original file-wide box, read and top-level limits.
    async function* fragmentTracks(first) {
        yield* boxes(first);
        for await (const box of boxes({start:first.end,end:file.size})) {
            if (--topLevel<0 || ['ftyp','moov','mfra'].includes(box.type)) return;
            if (box.type==='moof') yield* boxes(box);
        }
    }
    // An unfinished fragmented recording may have empty sample tables.
    // Read one fragment's actual decode intervals, never extrapolate a total.
    async function fragmentRate(fragment,mvex,row,hz) {
        if (!hz) return;
        for await (const traf of fragmentTracks(fragment)) {
            if (traf.type!=='traf') continue;
            const parts=await children(traf), tfhd=one(parts,'tfhd');
            const head=await read(tfhd,Math.min(32,tfhd.end-tfhd.start)), flags=head.getUint32(0);
            if (head.getUint32(4)!==row.track) continue;
            check(!(flags&0xff010000));
            let delta;
            if (flags&8) delta=head.getUint32(8+(flags&1?8:0)+(flags&2?4:0));
            else if (mvex) for await (const box of boxes(mvex)) {
                if (box.type!=='trex') continue;
                const defaults=await read(box,24);
                if (defaults.getUint32(4)===row.track) delta=defaults.getUint32(12);
            }
            let count=0,ticks=0;
            for (const run of parts.get('trun')||[]) {
                const h=await read(run,8), f=h.getUint32(0), n=h.getUint32(4);
                const skip=8+(f&1?4:0)+(f&4?4:0);
                const stride=[256,512,1024,2048].filter(flag=>f&flag).length*4;
                count+=n;
                check(!(f&~0x01000f05) && count<=16384 && run.end-run.start===skip+n*stride);
                if (f&256) {
                    const times=await read(run,n*stride,skip);
                    for (let i=0;i<n*stride;i+=stride) {
                        const d=times.getUint32(i);
                        check(d);
                        ticks+=d;
                    }
                } else {
                    check(delta);
                    ticks+=n*delta;
                }
            }
            const fps=count*hz/ticks;
            if (fps>0 && fps<=1000) Object.assign(row,{fps,timing:'first fragment average'});
            return;
        }
    }
    try {
        check(file instanceof Blob && Number.isSafeInteger(file.size));
        let format='MP4 / MOV',moov,fragment,mediaData=false;
        for await (const box of boxes({start:0,end:file.size})) {
            if (--topLevel<0) break;
            if (box.type==='ftyp') {
                const major=code(await read(box,4),0);
                if (major==='qt  ') format='QuickTime MOV';
                else if (/^[a-z0-9 ]{4}$/i.test(major)) format='MP4 · '+major.trim();
            } else if (box.type==='moov') {
                check(!moov);
                moov=box;
            } else if (box.type==='moof' && moov) {
                if (fragment) break;
                fragment=box;
                if (mediaData) break;
            } else if (box.type==='mdat' && box.end>box.start) {
                // An HLS initialization file can describe tracks without a single packet.
                mediaData=true;
                if (fragment) break;
            }
        }
        if (!moov) return null;
        const movie=await children(moov), tracks=[], seen=new Set(), entries=movie.get('trak')||[];
        const mvex=movie.get('mvex')?.[0];
        check(entries.length<=32);
        let seconds=null;
        try {
            const {hz,ticks}=await clock(one(movie,'mvhd'));
            if (hz && ticks) seconds=ticks/hz;
        } catch { signal?.throwIfAborted(); }
        for (const entry of entries) {
            try {
                const trak=await children(entry), tkhd=one(trak,'tkhd');
                const tk=await read(tkhd,Math.min(96,tkhd.end-tkhd.start)), version=tk.getUint8(0);
                const track=tk.getUint32(version?20:12);
                check(version<=1 && track && !seen.has(track));
                seen.add(track);
                const media=await children(one(trak,'mdia'));
                const type=code(await read(one(media,'hdlr'),12),8);
                const kind=type==='vide'?'video':type==='soun'?'audio':
                    ['sbtl','subt','text','clcp'].includes(type)?'text':'other';
                const info=await children(one(media,'minf')), table=await children(one(info,'stbl'));
                const desc=one(table,'stsd'), header=await read(desc,8);
                check(!header.getUint32(0) && header.getUint32(4)===1);
                const {value:sample}=await boxes(desc,8).next();
                const codec=sample.type;
                check(sample.end===desc.end && /^[ -~]{4}$/.test(codec) && !['encv','enca'].includes(codec));
                const row={track,kind,codec,displayOnly:true};
                if (kind==='video') {
                    const v=await read(sample,78), w=v.getUint16(24), h=v.getUint16(26), start=version?52:40;
                    check(w && h);
                    const turn=!tk.getInt32(start) && !tk.getInt32(start+16) &&
                        Math.abs(tk.getInt32(start+4))===65536 && Math.abs(tk.getInt32(start+12))===65536;
                    Object.assign(row,{width:turn?h:w,height:turn?w:h});
                    if (turn) row.coded=w+'×'+h;
                }
                tracks.push(row);
                let hz,ticks;
                try { ({hz,ticks}=await clock(one(media,'mdhd'))); }
                catch { signal?.throwIfAborted(); }
                try {
                    if (kind==='video') await picture(sample,row);
                    if (kind==='audio') await sound(sample,row,hz);
                } catch { signal?.throwIfAborted(); }
                if (hz && ticks && !fragment) row.duration=ticks/hz;
                if (kind==='video') {
                    if (fragment) await fragmentRate(fragment,mvex,row,hz);
                    else await timing(table,row,hz,ticks);
                }
            } catch { signal?.throwIfAborted(); } // Keep usable descriptions from independent tracks.
        }
        const video=tracks.find(t=>t.kind==='video');
        return video?{format,video,tracks,seconds,mediaData,displayOnly:true}:null;
    } catch {
        signal?.throwIfAborted();
        return null;
    }
}

function isMatroska(file) {
    return /^video\/(?:webm|(?:x-)?matroska)(?:;|$)/i.test(file.type) || /\.(?:webm|mkv)$/i.test(file.name || '');
}

// Read only Matroska / WebM headers before the first Cluster. Tagged rates
// belong in stream info only. They cannot establish sample sizes or timing.
export async function matroskaDeckInfo(file, signal) {
  signal?.throwIfAborted();
  const bytes = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  signal?.throwIfAborted();
  let budget = 2048;

  // EBML IDs keep the leading marker bit. Sizes remove it, with all
  // remaining bits set indicating an unknown length (streaming Segment).
  function* fields([p, end] = [0, 0], scope = '') {
    function vint(id) {
      const n = Math.clz32(bytes[p]) - 23;
      if (n > (id ? 4 : 8) || p + n > end) throw new Error();
      const mask = 255 >> n;
      let v = bytes[p++] & (id ? 255 : mask);
      let unknown = !id && v === mask;
      for (let i = 1; i < n; i++) {
        unknown = unknown && bytes[p] === 255;
        v = v * 256 + bytes[p++];
      }
      return unknown ? Infinity : v;
    }
    while (p < end) {
      if (--budget < 0) throw new Error();
      const id = vint(true);
      if (scope === 'segment' && id === 0x1f43b675) return; // Cluster
      const size = vint(false);
      if (scope === 'root' && id === 0x18538067) {
        yield [id, [p, Math.min(end, p + size)]];
        return;
      }
      if (size > end - p) throw new Error();
      yield [id, [p, p + size]];
      p += size;
    }
  }
  function uint([p, end] = [0, 0]) {
    if (end - p > 8) throw new Error();
    let n = 0;
    while (p < end) n = n * 256 + bytes[p++];
    return Number.isSafeInteger(n) ? n : 0;
  }
  function text([p, end] = [0, 0]) {
    if (end - p > 32) return '';
    return String.fromCharCode(...bytes.subarray(p, end)).replace(/\0+$/, '');
  }
  const view = new DataView(bytes.buffer);
  function float([p, end] = [0, 0]) {
    return end - p === 8 ? view.getFloat64(p) : end - p === 4 ? view.getFloat32(p) : 0;
  }
  // TrackUID and TagTrackUID are unsigned 64-bit values, not track numbers.
  // Preserve every bit, including when two UIDs round to the same Number.
  function uid([p, end] = [0, 0]) {
    if (end - p > 8) return 0n;
    let n = 0n;
    while (p < end) n = (n << 8n) | BigInt(bytes[p++]);
    return n;
  }
  function readTags(tags, rates) {
    for (const [id, range] of fields(tags)) {
      if (id !== 0x7373) continue; // Tag
      const tag = [...fields(range)];
      const targets = tag.filter(([id]) => id === 0x63c0);
      if (targets.length !== 1) continue;
      const refs = [...fields(targets[0][1])].filter(([id]) =>
        [0x63c5, 0x63c9, 0x63c4, 0x63c6].includes(id)); // track, edition, chapter, attachment
      if (refs.length !== 1 || refs[0][0] !== 0x63c5) continue;
      const key = uid(refs[0][1]);
      if (!key) continue;
      for (const [id, range] of tag) {
        if (id !== 0x67c8) continue; // SimpleTag
        const parts = [...fields(range)];
        const names = parts.filter(([id]) => id === 0x45a3);
        if (names.length !== 1 || text(names[0][1]) !== 'BPS') continue;
        const values = parts.filter(([id]) => id === 0x4487);
        const value = values.length === 1 ? text(values[0][1]) : '';
        const rate = /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(+value) ? +value : null;
        rates.set(key, rates.has(key) && rates.get(key) !== rate ? null : rate);
      }
    }
  }
  try {
    const root = new Map(fields([0, bytes.length], 'root'));
    const header = new Map(fields(root.get(0x1a45dfa3)));
    const docType = text(header.get(0x4282));
    const format = docType === 'webm' ? 'WebM' : docType === 'matroska' ? 'Matroska' : '';
    if (!format) return null;
    const elements = [...fields(root.get(0x18538067), 'segment')];
    const segment = new Map(elements);
    const info = new Map(fields(segment.get(0x1549a966)));
    const ticks = float(info.get(0x4489));
    const scale = info.has(0x2ad7b1) ? uint(info.get(0x2ad7b1)) : 1e6;
    const duration = ticks * scale / 1e9;
    const seconds = Number.isFinite(duration) && duration > 0 ? duration : null;
    const codecs = new Map(Object.entries({
      V_VP9:'VP9', V_VP8:'VP8', V_AV1:'AV1', 'V_MPEG4/ISO/AVC':'H.264',
      'V_MPEGH/ISO/HEVC':'HEVC', V_MPEG2:'MPEG-2', V_PRORES:'ProRes', V_FFV1:'FFV1',
      A_OPUS:'Opus', A_VORBIS:'Vorbis', A_AAC:'AAC', A_FLAC:'FLAC', A_AC3:'AC-3',
      A_EAC3:'E-AC-3', 'A_MPEG/L3':'MP3', 'A_PCM/INT/LIT':'PCM', 'A_PCM/INT/BIG':'PCM'
    }));
    const tracks = [], numbers = new Set(), byUid = new Map();
    for (const [id, range] of fields(segment.get(0x1654ae6b))) {
      if (id !== 0xae) continue;
      const parts = [...fields(range)];
      if (parts.filter(([id]) => id === 0x73c5).length > 1) return null;
      const entry = new Map(parts);
      const track = uint(entry.get(0xd7)), key = uid(entry.get(0x73c5));
      if (!track || numbers.has(track) || numbers.size >= 32 || (key && byUid.has(key))) return null;
      numbers.add(track);
      if (key) byUid.set(key, null); // Reserve UIDs even for unsupported tracks.
      const type = uint(entry.get(0x83)), name = text(entry.get(0x86));
      if (type !== 1 && type !== 2) continue;
      const codec = codecs.get(name);
      if (!codec || !name.startsWith(type === 1 ? 'V_' : 'A_')) continue;
      const row = {track, codec, kind: type === 1 ? 'video' : 'audio'};
      if (type === 1) {
        const picture = new Map(fields(entry.get(0xe0)));
        const w = uint(picture.get(0xb0)), h = uint(picture.get(0xba));
        if (!w || !h || w > 65535 || h > 65535) return null;
        const pixels = !uint(picture.get(0x54b2)); // DisplayUnit
        row.width = (pixels && uint(picture.get(0x54b0))) || w;
        row.height = (pixels && uint(picture.get(0x54ba))) || h;
        if (row.width > 65535 || row.height > 65535) return null;
        if (row.width !== w || row.height !== h) row.coded = w + '×' + h;
        const ns = uint(entry.get(0x23e383)); // DefaultDuration in nanoseconds
        row.fps = ns ? 1e9 / ns : null;
        row.timing = 'nominal';
      } else {
        const audio = new Map(fields(entry.get(0xe1)));
        const hz = float(audio.get(0xb5)), channels = uint(audio.get(0x9f));
        if (hz >= 1 && hz <= 768000) row.hz = hz;
        if (channels && channels <= 256) row.channels = channels;
      }
      tracks.push(row);
      if (key) byUid.set(key, row);
    }
    const video = tracks.find(t => t.kind === 'video');
    if (!video) return null;
    // Parse optional tag contents separately. Keep basic details if they fail.
    const rates = new Map();
    try {
      for (const [id, range] of elements) if (id === 0x1254c367) readTags(range, rates);
      for (const [key, rate] of rates) {
        const row = byUid.get(key);
        if (rate && row) row.taggedBps = rate;
      }
    } catch { /* Ignore an incomplete set of tags. */ }
    return {format, video, tracks, seconds};
  } catch {
    return null;
  }
}

// The readout follows the tape, independent of the active analysis tab.
// Never infer a source frame rate from screen refresh or preview callbacks.
// Parse bounded AVI stream descriptions, never frame payload or index data.
// As with a fragmented MOV, the stream header describes nominal timing only.
async function aviDeckInfo(file,signal) {
    const data=new DataView(await file.slice(0,256*1024).arrayBuffer());
    signal.throwIfAborted();
    const code=i=>String.fromCharCode(...new Uint8Array(data.buffer,i,4));
    const u32=i=>data.getUint32(i,true);
    let budget=1024;
    function* chunks(start,end) {
        for(let i=start;i+8<=end && --budget>0;) {
            const size=u32(i+4), tail=i+8+size;
            if(tail>end) return;
            yield {type:code(i),data:i+8,end:tail,size};
            i=tail+(size%2);
        }
    }
    const tracks=[];
    for (const list of chunks(12,Math.min(data.byteLength,u32(4)+8))) {
        if (list.type!=='LIST' || list.size<4 || code(list.data)!=='hdrl') continue;
        for (const item of chunks(list.data+4,list.end)) {
            if (item.type!=='LIST' || item.size<4 || code(item.data)!=='strl') continue;
            const entries=Array.from(chunks(item.data+4,item.end));
            const sh=entries.find(x=>x.type==='strh'), sf=entries.find(x=>x.type==='strf');
            if (!sh || !sf || sh.size<48 || tracks.length>=32) continue;
            const track=tracks.length+1, p=sf.data, t=sh.data;
            if (code(t)==='vids' && sf.size>=40 && u32(p)>=40) {
                const width=data.getInt32(p+4,true), height=Math.abs(data.getInt32(p+8,true));
                const compression=code(p+16), fps=u32(t+24)/u32(t+20);
                if (width<=0 || height<=0) continue;
                const codec=/^[ -~]{4}$/.test(compression)?compression:u32(p+16)===0?'RGB':'Unknown';
                const row={track,kind:'video',codec,width,height};
                if (fps>0 && fps<=1000) Object.assign(row,{fps,timing:'nominal'});
                tracks.push(row);
            } else if (code(t)==='auds' && sf.size>=16) {
                const codec=({1:'PCM',3:'Float PCM',85:'MP3',255:'AAC'})[data.getUint16(p,true)]||'WAVE audio';
                tracks.push({track,kind:'audio',codec,channels:data.getUint16(p+2,true),hz:u32(p+4)});
            }
        }
        break;
    }
    return {format:'AVI',tracks,video:tracks.find(t=>t.kind==='video'),displayOnly:true};
}

// Identification alone is useful for files that the player cannot decode.
// Keep the read bounded and never feed tentative information to an encoder.
async function identifyDeckFile(file,signal) {
    signal.throwIfAborted();
    const v=new DataView(await file.slice(0,32).arrayBuffer());
    signal.throwIfAborted();
    const tag=(i=0)=>i+4<=v.byteLength?v.getUint32(i):null;
    if (tag()===0x1a45dfa3) return matroskaDeckInfo(file,signal);
    let format;
    if (tag()===0x52494646 && tag(8)===0x41564920) return aviDeckInfo(file,signal);
    if (tag()===0x52494646 && tag(8)===0x57415645) format='WAVE';
    if (tag()===0x060e2b34 && tag(4)===0x02050101) format='MXF';
    if (tag()===0x4f676753) format='Ogg';
    if (tag()===0x664c6143) format='FLAC';
    if (tag()===0x6e75742f && tag(4)===0x6d756c74) format='NUT';
    if (tag(4)===0x66747970) format=tag(8)===0x71742020?'QuickTime MOV':'ISO media';
    if (format) return {format,displayOnly:true};
}

export function mountTapeFormats(av1Deliveries,onHeader,bindDownload) {
    const dialog=get('format-view'), body=get('format-fields'), title=get('format-title');
    const states=new Map(), cache=new WeakMap();
    let notify;
    let showing;
    const finite=n=>Number.isFinite(n)&&n>0;
    const rate=n=>finite(n)?n>=1e6?(n/1e6).toFixed(2)+' Mb/s':Math.round(n/1e3)+' kb/s':'';
    const fps=n=>finite(n)&&n<=1000 ? Number(n.toFixed(3))+' fps':'';
    const names=new Map(Object.entries({avc1:'H.264',avc3:'H.264',hev1:'HEVC',hvc1:'HEVC',
        av01:'AV1',vp09:'VP9',vp08:'VP8',H264:'H.264',MJPG:'MJPEG',FMP4:'MPEG-4',apch:'ProRes HQ',apcn:'ProRes 422',apcs:'ProRes LT',
        apco:'ProRes Proxy',ap4h:'ProRes 4444',ap4x:'ProRes XQ',mp4v:'MPEG-4',mp4a:'MP4A',
        'ac-3':'AC-3','ec-3':'E-AC-3',sowt:'PCM',twos:'PCM',lpcm:'PCM'}));
    const codec=t=>names.get(t.codec)||t.codec;
    const audioFields=t=>[t.profile||codec(t),t.hz?t.hz/1000+' kHz':'',t.channels?t.channels+' ch':''];
    const show=s=>{
        const {side,rows}=s;
        showing=side;
        title.textContent='Tape '+side.toUpperCase()+' · Stream info';
        dialog.dataset.side=side;
        bindDownload?.(s);
        const filename=get('name-'+side).textContent;
        get('format-file').textContent=/[/?#]/.test(filename)?'Selected source':filename;
        const meters=get('format-meters');
        meters.replaceChildren();
        for (const [label,value] of s.meters) {
            const cell=add(meters,'div');
            add(cell,'span','',label);
            add(cell,'strong','',value||'—');
        }
        body.replaceChildren();
        for (const [label,value] of rows) {
            if (!value) continue;
            const group=/ #\d+$/.test(label)?'stream':'';
            add(body,'dt',group,label);
            add(body,'dd',group,value);
        }
        if (!dialog.open) dialog.showModal();
    };
    get('format-close').onclick=()=>dialog.close();
    dialog.onclose=()=>{
        if (dialog.open) return;
        showing=null;
        bindDownload?.(null);
        body.replaceChildren();
        get('format-file').textContent='';
        get('format-meters').replaceChildren();
    };
    function paint(s) {
        const {side,source,mux,track,m,seq,header,button}=s;
        const ts=!!s.ts;
        const video=header?.video;
        const width=video?.width||m?.width, height=video?.height||m?.height;
        const size=width&&height ? width+'×'+height:'';
        let speed=fps(video?.fps), timing=video?.timing;
        if (!speed && m?.decoded && m.decoded===seq?.length && !m.overview && seq.length>1) {
            speed=fps((seq.length-1)*1e6/(seq.at(-1).timeUs-seq[0].timeUs));
            timing='decoded average';
        }
        const seconds=header?.seconds||(!m?.durationEstimated && m?.duration);
        const total=!ts && finite(seconds)?8*source.size/seconds:null;
        const extension=source.name?.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase();
        const mime=(m?.mime||source.type||'').split(';')[0];
        // The native picker may return just the program's MP4 for playback.
        // Never label the byte length of that copy as the size of the full transport.
        const tsCopy=ts && source===s.file && source.type!=='video/mp2t' && /\(TS (?:preview|copy [0-9]+ · P[0-9]+(?: · video only)?)\)\.mp4$/i.test(source.name||'');
        const format=tsCopy?'MP4 playback copy':ts?'MPEG-TS':header?.format||
            (extension?extension+' file':mime && mime!=='application/octet-stream'?mime:'Local file');
        const storage=source.size>=1048576?(source.size/1048576).toFixed(2)+' MiB':
            source.size>=1024?(source.size/1024).toFixed(1)+' KiB':source.size+' bytes';
        const kind=track?.codec||(video?codec(video):'');
        const amount=rate(mux?.videoBps||video?.bps||mux?.muxBps||total);
        const label=mux?.videoBps?'Video PID':video?.bps?'Video':mux?.muxBps?'Multiplex':'File';
        const original=av1Deliveries?.get(source);
        const labelText=tsCopy?'TS → MP4 · '+storage:original?'AV1 original · H.264 preview':[kind||format,amount||(!size?storage:'')].filter(Boolean).join(' · ');
        const info=[size,speed && (timing==='decoded average'?'≈':'')+speed,labelText].filter(Boolean);
        const rows=[['Format',format],[tsCopy?'Playback copy size':'Size',storage],
            ['Duration',finite(seconds)?seconds.toFixed(3)+' s':''],['File average',rate(total)],
            ['Program',track?'P'+track.program+' · PID '+track.pid:''],['Multiplex',rate(mux?.muxBps)],
            ['Video',kind],['Display size',size],['Coded size',video?.coded],['Frame rate',speed?[speed,timing].filter(Boolean).join(' · '):''],
            ['Video samples',video?.count?.toLocaleString('en-US')],['Profile',video?.profile],
            ['Bit depth',video?.depth?video.depth+' bit':''],['Color tags',video?.color],
            ['Video PID',rate(mux?.videoBps)],['Audio',header?.audio||mux?.audio]];
        if (ts && kind==='MPEG-2' && s.file?.transportTrim)
            rows.push(['Playback copy','Selected MPEG-2 video only.']);
        for (const t of header?.tracks||[]) {
            const timing=fps(t.fps);
            const tagged=t.taggedBps && (t.taggedBps<1000?t.taggedBps+' b/s':rate(t.taggedBps));
            const details=t.kind==='audio'?audioFields(t):[codec(t),t.width&&t.height?t.width+'×'+t.height:'',
                timing && t.timing==='nominal'?timing+' nominal':timing];
            details.push(rate(t.bps),tagged && 'tagged '+tagged);
            rows.push([t.kind[0].toUpperCase()+t.kind.slice(1)+' #'+t.track,details.filter(Boolean).join(' · ')]);
        }
        if(!size || !speed || !kind) rows.push(['Details',s.pending?'Reading stream headers…':
            ts && !track?'Choose a program to see its video details.':'Some stream details are unavailable. Analyze the tape to check the decoded picture.']);
        if (original) {
            rows.unshift(['Original','AV1 MP4 · '+(original.size/1048576).toFixed(2)+' MiB · Save and VMAF'],
                ['AV1 video bitrate',rate(original.videoBps)||'Unavailable'],
                ['Playback copy','H.264 · All details below describe this preview.']);
        }
        if (header?.displayOnly && video) rows.push(['Source','Stream headers only. Playback and scoring are checked separately.']);
        s.meters=[['Picture',size],['Frame rate',speed],original?['AV1 video',rate(original.videoBps)]:[label+' rate',amount]];
        s.rows=rows;
        button.classList.toggle('av1-preview',!!original);
        const desc=info.join(' · ')+(!original && amount?' · '+label+' bitrate':'');
        button.title=desc+' · Open stream info';
        button.setAttribute('aria-label','Tape '+side.toUpperCase()+' stream info · '+desc);
        for (const [i,value] of [[0,[size,speed&&(timing==='decoded average'?'≈':'')+speed].filter(Boolean).join(' · ')],
            [1,labelText]]) {
            button.children[i].textContent=value;
            button.children[i].hidden=!value;
        }
        if (showing===side && dialog.open) show(s);
        notify?.(side,s);
    }
    async function probe(file,signal) {
        if (cache.has(file)) return cache.get(file);
        let parsed;
        if (isMatroska(file)) {
            parsed=await matroskaDeckInfo(file,signal);
        } else {
            let missingMedia=false;
            const tracks=await trackBitrates(file,signal,true,false,null,()=>{missingMedia=true;});
            const video=tracks.find(t=>t.kind==='video');
            const header=await isoDeckInfo(file,signal);
            if (!video) {
                parsed=header||await identifyDeckFile(file,signal);
                if (parsed && missingMedia) parsed.missingMedia=true;
            }
            else {
                // Preserve the original verified object for non-display callers.
                const rows=tracks.map(t=>{
                    const extra=header?.tracks.find(x=>x.track===t.track && x.kind===t.kind && x.codec===t.codec);
                    return extra?{...extra,...t}:t;
                });
                parsed={format:video.container,video:rows[tracks.indexOf(video)],tracks:rows,
                    seconds:video.seconds,verifiedVideo:video};
            }
        }
        signal.throwIfAborted();
        if (parsed) cache.set(file,parsed);
        return parsed;
    }
    const update=(side,file,recording,mux,m,seq)=>{
        const source=recording?.file||file, button=get('format-'+side);
        const ts=!!recording || file?.type==='video/mp2t';
        let s=states.get(side);
        if (s && (s.source!==source || s.ts!==ts || s.file!==file || s.selection!==recording?.selection)) {
            s.cancel.abort();
            if (showing===side && dialog.open) dialog.close();
            states.delete(side);
            notify?.(side,null);
            s=null;
        }
        const empty=!(source instanceof Blob);
        button.hidden=empty;
        if(empty) {
            button.onclick=null;
            button.removeAttribute('title');
            button.removeAttribute('aria-label');
            for (const el of button.children)el.textContent='';
            return;
        }
        if (!s) {
            s={side,button,source,file,ts,selection:recording?.selection,cancel:new AbortController(),pending:!ts};
            states.set(side,s);
            button.onclick=()=>show(s);
            if(!ts) probe(file,s.cancel.signal).catch(()=>null).then(header=>{
                if (states.get(side)!==s) return;
                s.header=header;
                s.pending=false;
                paint(s);
                if (header?.video) onHeader?.(side);
            });
        }
        const track=recording?.options?.find(t=>t.pid===recording.selection?.pid && t.program===recording.selection?.program);
        if (s.painted && s.track===track && s.mux===mux && s.m===m && s.seq===seq) return;
        s.painted=true;
        s.track=track;
        s.mux=mux;
        s.m=m;
        s.seq=seq;
        paint(s);
    };
    update.watch=fn=>{notify=fn;};
    update.report=side=>{
        const deck=states.get(side);
        if (!deck?.rows) return [];
        const fields=new Map(deck.rows);
        if (!fields.get('Audio')) {
            // Use the same header fields as Audio #N, without per-track bitrates.
            const audio=deck.header?.tracks?.filter(t=>t.kind==='audio');
            if (audio?.length) {
                const formats=[...new Set(audio.map(t=>audioFields(t).filter(Boolean).join(' ')))];
                const count=audio.length===1?'1 audio track':audio.length+' audio tracks';
                const summary=formats.slice(0,2).join(' / ')+(formats.length>2?' / …':'');
                fields.set('Audio',count+' · '+summary);
            }
        }
        const labels=['Format','Video','Profile','Bit depth','Display size','Frame rate','Duration','Size','Audio'];
        const facts=labels.map(key=>fields.get(key)).filter(Boolean);
        if (fields.has('Playback copy')) facts.unshift('Playback copy');
        return facts;
    };
    update.video=side=>{
        const header=states.get(side)?.header;
        return header?.displayOnly?undefined:header?.verifiedVideo??header?.video;
    };
    return update;
}
