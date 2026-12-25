import { blindTimeline, blindSummary, renditionCheck, draftCaption } from './experiment.js?v=studio0613';
import { ratingStorage, readRatingFile, pictureMetrics, savedGap } from './result-store.js?v=studio0712';

// Personal observations are local to a measured comparison. They never
// participate in matching, objective scores or the pair CSV.
const limit = 128;
const types = new Map([
    ['overall','Overall'], ['detail','Detail'], ['motion','Motion'],
    ['banding','Banding'], ['audio','Audio'], ['sync','A/V sync'],
]);
const grades = ['Bad','Poor','Fair','Good','Excellent'];
const integer = n => Number.isSafeInteger(n) && n >= 0;
const flag = v => Number(!!v);

function add(parent, tag, cls, label) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    parent.append(el);
    return el;
}

function button(parent, label, click) {
    const el = add(parent,'button','',label);
    el.type = 'button';
    el.addEventListener('click',click);
    return el;
}

// Take the displayed position at the moment of the vote. A solo slider has
// different semantics, so leave the location blank without a verified pair.
function position({pairs,sequences}, number = document.getElementById('timeline')?.valueAsNumber) {
    const pair = integer(number) && pairs[number - 1];
    const a = pair && sequences[0][pair.reference]?.timeUs;
    const b = pair && sequences[1][pair.candidate]?.timeUs;
    return integer(a) && integer(b)
        ? {pair_number:number,a_time_us:a,b_time_us:b}
        : {pair_number:'',a_time_us:'',b_time_us:''};
}

// Keep a small, read-only comparison in this window. Never retain a File,
// a playback grant, a complete graph or a second active player bookmark.
export function reviewColumn(s,{name,hashes,key,recipe}={}) {
    const {preview:p,selection,picture,vmaf:v,packets,audio,ratings}=s;
    if (!p && !v && !packets) return null;
    const seconds=n=>(n/1000).toFixed(3)+' s';
    const cues=s.startMs.map(seconds).join(' / '), length=s.lengthMs==null?'To end':seconds(s.lengthMs);
    const rows=new Map();
    const row=(k,text)=>rows.set(k,String(text));
    if (recipe) {
        row('Encoder',[recipe.codec,recipe.preset,recipe.pixel_format].filter(Boolean).join(' · '));
        row('Target',recipe.crf!=null?'CRF '+recipe.crf:recipe.bitrate_kbps+' kb/s');
        if (recipe.width) row('Size',recipe.width+' × '+recipe.height);
        if (recipe.fps) row('Rate',recipe.fps+' fps');
        if (recipe.max_gop!=null) row('GOP',recipe.max_gop);
        if (recipe.max_b_frames!=null) row('B frames',recipe.max_b_frames);
        if (recipe.audio_kbps!=null) row('Audio target',recipe.audio_kbps+' kb/s');
    }
    if (p) {
        row('Start A / B',cues);
        row('Length',length);
        const count=p.pairs.length, i=selection?.previewPair;
        row('Pairs',count);
        row('Likely · unscored',(s.likely?.starts.length??0)*2);
        const gap=savedGap(s);
        if (gap) {
            row('Saved gap',gap.likely?'Likely pair · Unscored':'Unpaired · Unscored');
            row('Sample A / B',gap.indices.map(n=>n==null?'—':n+1).join(' / '));
            row('Time A / B',gap.indices.map((n,k)=>n==null?'—':(p.timesUs[k][n]/1e6).toFixed(3)+' s').join(' / '));
        }
        row('Unpaired A / B',p.timesUs.map(t=>t.length-count).join(' / '));
        const warnings=p.seek?['Approximate seek']:[];
        for (const [flag,label] of [['skipped','Capture warning'],['partial','Partial'],['truncated','Excerpt']]) {
            const sides=['A','B'].filter((_,k)=>p[flag][k]);
            if (sides.length) warnings.push(label+' '+sides.join('/'));
        }
        row('Capture',warnings.join(' · ')||'No flags');
        if (i!=null) {
            row('Saved pair',i+1);
            row('Time A / B',p.pairs[i].map((n,k)=>(p.timesUs[k][n]/1e6).toFixed(3)+' s').join(' / '));
            const match=s.readings?.[i];
            if (match) {
                row('Hash distance',match[0]+'/64');
                row('RGB MSE',match[1].toFixed(2));
            }
        }
        if (picture) {
            row('Picture','AB'[picture.side]+' · '+pictureMetrics.find(m=>m[1]===picture.metric)[0]);
            for (const [code,label] of [[1,'Capture gaps'],[2,'Clock gaps']])
                row(label+' A / B',picture.decks.map(deck=>deck.filter(r=>r[6]===code).length).join(' / '));
        }
    }
    for (const side of ['a','b']) {
        const graph=packets?.[side];
        if (!graph) continue;
        const k=side.toUpperCase();
        row('Program '+k,graph.program);
        row('Video PID '+k,graph.pid);
        if (graph.audioPID!=null) row('Audio PID '+k,graph.audioPID);
        row('Mux errors '+k,graph.errors.reduce((a,b)=>a+b,0));
        if (graph.pcrMs.some(Number.isFinite)) row('Peak PCR '+k,Math.max(...graph.pcrMs).toFixed(2)+' ms');
    }
    if (audio) {
        row('Sound A / B',audio.decks.map(d=>d?d.sampleRate/1000+' kHz':'—').join(' / '));
        const drift=audio.driftUs.filter(Number.isFinite);
        if (drift.length) row('Drift range',(Math.min(...drift)/1000).toFixed(1)+' to '+(Math.max(...drift)/1000).toFixed(1)+' ms');
    }
    if (v) {
        row('VMAF input',v.target.join(' × ')+' · '+(v.signal==='bt709'?'BT.709':'HLG diagnostic'));
        row('Scored / A / B',[v.scored,...v.counts].join(' / '));
        for (const k of ['neg','v1','legacy']) row('VMAF '+(k==='neg'?'NEG':k),(v.mean_milli[k]/1000).toFixed(3));
        const q=selection?.quality;
        if (q) row('Saved score',q.metric+' · row '+(q.row+1));
    }
    if (ratings) for (const [type,label] of types) {
        const votes=ratings.filter(v=>v.type===type);
        if (votes.length) row(label+' rating',votes.map(v=>v.score+'/5').join(', '));
    }
    return {name,rows,hashes,key,window:p?[...s.startMs,s.lengthMs??null].join('/'):null};
}

export function compareReviews(host,first,second) {
    host.replaceChildren();
    const sameFiles=first.hashes?.[0] && second.hashes?.[0];
    const sameKey=first.key && first.key===second.key;
    const source=sameFiles ? (first.hashes[0]===second.hashes[0]?
        (first.hashes[1]===second.hashes[1]?'Same A and B files.':'Same reference, different B files.'):
        'Different reference files.') : sameKey?'Same files and cues.':'Shared reference unverified.';
    const changed=first.window && second.window && first.window!==second.window;
    add(host,'p','',source+(changed?' Different preview windows.':'')+' Each column uses its own saved measurements.');
    const table=add(host,'table','revision-table');
    add(table,'caption','','Saved reviews');
    const header=add(add(table,'thead'),'tr');
    for (const title of ['Measure',first.name,second.name]) add(header,'th','',title).scope='col';
    const body=add(table,'tbody');
    for (const key of new Set([...first.rows.keys(),...second.rows.keys()])) {
        const tr=add(body,'tr');
        add(tr,'th','',key).scope='row';
        for (const column of [first,second]) add(tr,'td','',column.rows.get(key)??'—');
    }
    add(host,'small','','— means unavailable. Unpaired previews stay unscored. Capture warnings alone cannot establish a dropped frame. VMAF covers scored pairs from the full files.');
}

// Read-only evidence from one saved revision. Never import these observations
// into the current viewer's votes or recompute a full-file quality score.
export function savedPreview(host,settings,inspect) {
    const {preview,selection,readings,ratings,audio,picture,likely}=settings;
    const gap=savedGap(settings);
    const {pairs,timesUs}=preview;
    const origin=selection?.previewPair;
    const panel=add(host,'div','saved-preview');
    if (likely) add(panel,'span','',2*likely.starts.length+
        ' likely pairs · Neighboring pictures look nearly identical. These are included in the unpaired count and stay unscored.');
    const heading=add(panel,'strong');
    const clocks=add(panel,'span');
    let plot,slider,values,back,browse;
    if (readings) {
        values=add(panel,'span','saved-values');
        plot=add(panel,'canvas');
        plot.width=768;
        plot.height=116;
        plot.setAttribute('aria-hidden','true');
        slider=add(panel,'input');
        slider.type='range';
        slider.min='1';
        slider.max=String(pairs.length);
        slider.disabled=pairs.length<2;
        slider.setAttribute('aria-label','Saved preview pair');
        slider.oninput=()=>select(slider.valueAsNumber-1);
    }
    const actions=add(panel,'div','saved-pair-actions');
    let index;
    const show=button(actions,'View saved pair',()=>inspect(index,index==null?gap:null));
    show.className='console-key';
    if (readings && (origin!=null || gap)) {
        back=button(actions,'Return to saved',()=>gap?selectGap():select(origin));
        back.className='console-key';
    }
    if (gap && pairs.length) {
        browse=button(actions,'Browse verified pairs',()=>select(0));
        browse.className='console-key';
    }
    const followPicture=picture && savedPicture(panel,preview,picture,select);
    if (audio) savedAudio(panel,audio);
    if (ratings?.length) {
        const votes=add(panel,'details');
        add(votes,'summary','','Saved personal ratings · '+ratings.length);
        const history=add(votes,'ol','ratings-history');
        for (const {score,type,pair} of ratings) {
            const item=add(history,'li','',types.get(type)+' · '+score+'/5 · ');
            if (pair==null) add(item,'span','','No selected pair');
            else button(item,'View pair '+pair,()=>{ select(pair-1); inspect(pair-1); });
        }
    }
    // Same horizontal axis, separate scales. Break both traces at an edit.
    const x=i=>4+(plot.width-8)*(pairs.length===1?.5:i/(pairs.length-1));
    if (plot) {
        const ctx=plot.getContext('2d');
        const peak=readings.reduce((max,row)=>Math.max(max,row[1]),0);
        plot.title='Hash distance 0–64 · RGB MSE 0–'+peak.toFixed(2);
        for (const [col,scale,color] of [[0,64,'#8ce8d1'],[1,peak||1,'#ffb27e']]) {
            const y=54+col*57;
            ctx.fillStyle='#29434a';
            ctx.fillRect(0,y,plot.width,1);
            ctx.fillStyle=ctx.strokeStyle=color;
            ctx.lineWidth=2;
            ctx.beginPath();
            readings.forEach((row,i)=>{
                const height=y-48*row[col]/scale;
                if (i && pairs[i].every((v,k)=>v===pairs[i-1][k]+1)) ctx.lineTo(x(i),height);
                else ctx.moveTo(x(i),height);
                ctx.fillRect(x(i)-1,height-1,2,2);
            });
            ctx.stroke();
        }
        plot.onclick=e=>{
            const r=plot.getBoundingClientRect();
            if (r.width) select(Math.round(Math.min(1,Math.max(0,((e.clientX-r.left)*plot.width/r.width-4)/(plot.width-8)))*(pairs.length-1)));
        };
    }
    function selectGap() {
        index=null;
        heading.textContent=gap.likely?'Saved likely pair · Unscored':'Saved gap · Unscored';
        clocks.textContent=gap.indices.map((n,k)=>'AB'[k]+' '+(n==null?'—':(n+1)+' at '+
            (timesUs[k][n]/1e6).toFixed(3)+' s')).join(' · ');
        show.textContent='View saved gap';
        if (browse) browse.hidden=false;
        if (back) back.disabled=true;
        if (slider) {
            values.textContent='Choose a verified pair on the graph to see scores.';
            slider.hidden=true;
            plot.style.setProperty('--cursor','-100%');
        }
        followPicture?.(null,gap.indices);
    }
    function select(i) {
        index=i;
        show.textContent='View saved pair';
        if (browse) browse.hidden=true;
        const [a,b]=pairs[i];
        followPicture?.(i);
        heading.textContent='Saved preview · Pair '+(i+1)+' of '+pairs.length;
        clocks.textContent='A '+(a+1)+' at '+(timesUs[0][a]/1e6).toFixed(3)+' s · B '+(b+1)+' at '+(timesUs[1][b]/1e6).toFixed(3)+' s';
        if (back) back.disabled=origin===i;
        if (slider) {
            slider.hidden=false;
            slider.value=String(i+1);
            const [distance,mse]=readings[i];
            values.replaceChildren();
            add(values,'span','','Hash '+distance+'/64');
            add(values,'span','','RGB MSE '+mse.toFixed(2));
            slider.setAttribute('aria-valuetext','Pair '+(i+1)+', hash distance '+distance+', RGB MSE '+mse.toFixed(2));
            plot.style.setProperty('--cursor',100*x(i)/plot.width+'%');
        }
    }
    if (gap) selectGap();
    else select(origin??0);
}

// The source clocks can have different lengths. Follow a paired scrub on
// the chosen deck. Inspecting an unmatched sample never selects a new pair.
function savedPicture(host,{timesUs,pairs},{decks,side,metric},selectPair) {
    const box=add(host,'details','saved-picture');
    const title=add(box,'summary');
    const pick=add(box,'select');
    pick.setAttribute('aria-label','Saved picture graph');
    const plot=add(box,'canvas');
    plot.width=768;
    plot.height=120;
    plot.setAttribute('aria-hidden','true');
    const value=add(box,'span','saved-picture-value');
    const slider=add(box,'input');
    slider.type='range';
    slider.min='1';
    slider.setAttribute('aria-label','Saved picture sample');
    const indices=decks.map((rows,k)=>{
        for (const [name,key] of pictureMetrics) {
            const option=add(pick,'option','', (k?'B':'A')+' · '+name);
            option.value=k+':'+key;
        }
        return new Map(pairs.map((p,i)=>[p[k],i]));
    });
    let selected=pairs[0], rows, column;
    const x=i=>4+(plot.width-8)*(rows.length===1?.5:i/(rows.length-1));
    function mark(i) {
        slider.hidden=false;
        const row=rows[i],index=indices[side].get(i);
        const [name,,unit,scale]=pictureMetrics[column];
        const gap=row[6]===1?' · Capture gap':row[6]===2?' · Clock gap':'';
        const reading=row[column]===null?'No reading':Number((row[column]/scale).toFixed(3))+' '+unit;
        const at=(side?'B':'A')+' '+(i+1)+' · '+(timesUs[side][i]/1e6).toFixed(6)+' s';
        const pair=index===undefined?'Unpaired · Preview only':'Pair '+(index+1);
        title.textContent='Saved picture · '+(side?'B':'A')+' · '+name;
        value.textContent=at+' · '+reading+' · '+pair+gap;
        slider.value=String(i+1);
        slider.setAttribute('aria-valuetext',value.textContent);
        plot.style.setProperty('--cursor',100*x(i)/plot.width+'%');
    }
    function redraw() {
        rows=decks[side];
        column=pictureMetrics.findIndex(([,key])=>key===metric);
        slider.max=String(rows.length);
        slider.disabled=rows.length<2;
        const ctx=plot.getContext('2d');
        const max=column<2?64:Math.max(1,rows.reduce((m,r)=>Math.max(m,r[column]),0));
        ctx.clearRect(0,0,plot.width,plot.height);
        ctx.strokeStyle=ctx.fillStyle=side?'#ffb27e':'#8ce8d1';
        ctx.lineWidth=2;
        ctx.beginPath();
        rows.forEach((row,i)=>{
            if (row[column]===null) return;
            const y=plot.height-5-(plot.height-10)*row[column]/max;
            if (!i || row[6] || rows[i-1][column]===null) ctx.moveTo(x(i),y);
            else ctx.lineTo(x(i),y);
            ctx.fillRect(x(i)-1,y-1,2,2);
        });
        ctx.stroke();
        if (selected[side]==null) {
            value.textContent='No '+(side?'B':'A')+' sample at this gap.';
            plot.style.setProperty('--cursor','-100%');
            slider.hidden=true;
        } else mark(selected[side]);
    }
    function inspect(i) {
        const p=indices[side].get(i);
        if (p===undefined) mark(i);
        else selectPair(p);
    }
    pick.value=side+':'+metric;
    pick.onchange=()=>{
        side=Number(pick.value[0]);
        metric=pick.value.slice(2);
        redraw();
    };
    slider.oninput=()=>inspect(slider.valueAsNumber-1);
    plot.onclick=e=>{
        const r=plot.getBoundingClientRect();
        if (r.width) inspect(Math.round(Math.min(1,Math.max(0,((e.clientX-r.left)*plot.width/r.width-4)/(plot.width-8)))*(rows.length-1)));
    };
    redraw();
    return (i,gapIndices)=>{
        selected=gapIndices??pairs[i];
        if (selected[side]==null) {
            side=1-side;
            pick.value=side+':'+metric;
            redraw();
        } else mark(selected[side]);
    };
}

// The final bin may be shorter. Weight power by frames on each measured
// channel, as in the live meter. No PCM or unmeasured channels are needed.
function savedLevels({sampleRate,frames,binFrames,channels}) {
    let peak=0,power=0;
    for (const channel of channels) channel.forEach(([low,high,rms],i)=>{
        peak=Math.max(peak,Math.abs(low),Math.abs(high));
        power+=rms*rms*Math.min(binFrames,frames-i*binFrames);
    });
    return {peak,rms:Math.sqrt(power/(frames*channels.length)),duration:frames/sampleRate};
}

function savedAudio(host,{decks,driftUs}) {
    const panel=add(host,'div','saved-audio');
    panel.style.display='grid';
    panel.style.gridTemplateColumns='minmax(0,1fr)';
    panel.style.gap='4px';
    const levels=decks.map(deck=>deck && savedLevels(deck));
    const span=Math.max(...levels.map(l=>l?.duration??0));
    const scale=Math.max(1,...levels.map(l=>l?.peak??0));
    const db=v=>(v>0?(20*Math.log10(v)).toFixed(1):'−∞')+' dBFS';
    const sec=v=>v.toFixed(3)+' s';
    const details=document.createElement('details');
    add(details,'summary','','Inspect saved audio readings');

    function graph(cls,label) {
        const canvas=add(panel,'canvas',cls);
        canvas.width=768;
        canvas.height=112;
        canvas.style.cursor='default';
        canvas.style.background='#07171b';
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label',label);
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#19343b';
        for (let i=1;i<8;i++) ctx.fillRect(i*96,0,1,112);
        return ctx;
    }
    // Expose every plotted value without building thousands of DOM rows.
    // These cursors never seek the player or change the saved picture pair.
    function inspect(label,count,describe) {
        const text=add(details,'div');
        const range=add(details,'input');
        range.type='range';
        range.min='1';
        range.max=String(count);
        range.value='1';
        range.disabled=count===1;
        range.setAttribute('aria-label',label);
        range.oninput=()=>{
            const reading=describe(Number(range.value)-1);
            text.textContent=label+' · '+reading;
            range.setAttribute('aria-valuetext',reading);
        };
        range.oninput();
    }

    add(panel,'strong','','Saved audio levels');
    if (span) add(panel,'span','','0–'+sec(span)+' · ±'+Number(scale.toFixed(3))+' FS · Bright bars show RMS');
    add(panel,'span','caveat','Times are relative to each scan. Browser playback can shift the start or end slightly.');
    decks.forEach((deck,k)=>{
        const name=k?'B':'A',color=k?'#ffb27e':'#8ce8d1';
        if (!deck) return add(panel,'span','',name+' · No saved levels');
        const {frames,sampleRate,binFrames,channels}=deck;
        const {peak,rms,duration}=levels[k];
        const label=name+' · '+sec(duration)+' · '+channels.length+' ch · Peak '+db(peak)+' · RMS '+db(rms);
        add(panel,'span','',label).style.color=color;
        const ctx=graph('saved-wave',label+' · Waveform by channel, top to bottom');
        const lane=112/channels.length, factor=(lane/2-4)/scale;
        const time=i=>Math.min(frames,i*binFrames)/sampleRate;
        channels.forEach((bins,ch)=>{
            const center=(ch+.5)*lane;
            ctx.fillStyle='#446168';
            ctx.fillRect(0,center,768*duration/span,1);
            bins.forEach(([low,high,rms],i)=>{
                const x=768*time(i)/span,w=768*time(i+1)/span-x;
                ctx.fillStyle=color+'99';
                ctx.fillRect(x,center-high*factor,w,Math.max(1,(high-low)*factor));
                ctx.fillStyle=color;
                ctx.fillRect(x,center-rms*factor,w,2*rms*factor);
            });
        });
        inspect(name+' levels',channels[0].length,i=>sec(time(i))+'–'+sec(time(i+1))+
            channels.map((bins,ch)=>{
                const [low,high,rms]=bins[i];
                return ' · Ch '+(ch+1)+' min '+low.toFixed(4)+' / max '+high.toFixed(4)+' FS · RMS '+db(rms);
            }).join(''));
    });

    const usable=driftUs.filter(v=>v!==null);
    add(panel,'strong','','Relative A/V drift');
    if (!usable.length) add(panel,'span','','No reliable drift estimate saved.');
    else {
        const time=i=>sec((200+i*250)/1000);
        const ms=v=>(v>0?'+':'')+(v/1000).toFixed(3)+' ms';
        const peak=usable.reduce((a,b)=>Math.abs(b)>Math.abs(a)?b:a);
        const label='Largest change '+ms(peak)+' at A +'+time(driftUs.indexOf(peak))+
            ' · '+usable.length+' of '+driftUs.length+' windows usable';
        add(panel,'span','',label);
        const ctx=graph('saved-drift','Relative A/V drift · '+label);
        ctx.fillStyle='#49656b';
        ctx.fillRect(0,56,768,2);
        ctx.strokeStyle=ctx.fillStyle='#ffb27e';
        ctx.lineWidth=3;
        ctx.beginPath();
        driftUs.forEach((v,i)=>{
            if (v===null) return;
            const x=driftUs.length===1?384:4+760*i/(driftUs.length-1);
            const y=56-48*v/(Math.abs(peak)||1);
            if (i && driftUs[i-1]!==null) ctx.lineTo(x,y);
            else ctx.moveTo(x,y);
            ctx.fillRect(x-2,y-2,4,4);
        });
        ctx.stroke();
        add(panel,'span','','A +'+time(0)+' to +'+time(driftUs.length-1)+
            ' · Every 250 ms · Center 0 ms'+(usable.length<driftUs.length?' · Gaps have no estimate':''));
        add(panel,'span','','Positive means B audio moved later relative to picture since the first usable window.');
        inspect('A/V drift',driftUs.length,i=>'A +'+time(i)+' · '+
            (driftUs[i]===null?'Gap · No estimate':ms(driftUs[i])));
    }
    if (span || usable.length) panel.append(details);
}

// Each reviewer gets a random ID scoped to just this comparison. Reimporting
// a reply replaces that batch. No names, paths, file bytes or free text.
const newBatch=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),
    n=>n.toString(16).padStart(2,'0')).join('');
function downloadVotes(key,votes) {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify({schema:'tapedeck.ratings.v1',
        comparison:key,votes})],{type:'application/json'}));
    link.download='TapeDeck-ratings.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}
export function ratingExchange(host,key,desktop,mine) {
    const panel=add(host,'details','ratings-exchange');
    const title=add(panel,'summary','','Share & collect ratings');
    const stats=add(panel,'p');
    const controls=add(panel,'div','ratings-actions');
    const send=button(controls,'Share mine ↓',()=>downloadVotes(key,mine()));
    const file=add(controls,'input');
    file.type='file';
    file.accept='.json,application/json';
    file.multiple=!desktop;
    file.hidden=true;
    const collect=button(controls,'Collect ratings…',()=>file.click());
    const share=button(controls,'Export collection ↓',()=>downloadVotes(key,group));
    const clear=button(controls,'Clear collection',async()=>{
        if (!group.length || !confirm('Clear collected ratings for this comparison? Your own ratings stay saved.')) return;
        await store([]);
    });
    const note=add(panel,'p','ratings-note');
    note.setAttribute('role','status');
    add(panel,'small','','Send the ratings file with the tape. Collect replies for the same clips and range. Files contain scores, timing and anonymous IDs. Nothing is uploaded.');
    let group=[],busy=true;
    function update() {
        const own=mine();
        send.disabled=!own.length;
        collect.disabled=busy;
        share.disabled=clear.disabled=busy||!group.length;
        title.textContent='Share & collect ratings'+(group.length?' · '+group.length+' collected':'');
        const summary=[];
        for (const [type,label] of types) {
            const votes=group.filter(r=>r.type===type);
            if (votes.length) summary.push(label+' '+(votes.reduce((n,r)=>n+r.score,0)/votes.length).toFixed(2)+'/5 ('+votes.length+')');
        }
        const count=new Set(group.map(r=>r.batch)).size;
        stats.textContent=own.length+' of yours · '+count+(count===1?' reply set':' reply sets')+
            (summary.length?' · Collected means · '+summary.join(' · '):'');
    }
    async function store(next) {
        busy=true; update();
        try {
            await ratingStorage(key,desktop,next,true);
            group=next;
            note.textContent=group.length?'Saved on this device. Repeat replies replace earlier votes.':'Collection cleared.';
        } catch { note.textContent='Storage unavailable. The collection was not changed.'; }
        finally { busy=false; update(); }
    }
    file.onchange=async()=>{
        const files=Array.from(file.files);
        file.value='';
        if (busy || !files.length) return;
        busy=true; update();
        try {
            if (files.length>limit || files.some(f=>!f.size || f.size>32768)) throw Error();
            let next=group;
            for (const reply of files) {
                const rows=readRatingFile(await reply.text(),key);
                const ids=new Set(rows.map(r=>r.batch));
                if (mine().some(row=>ids.has(row.batch))) {
                    note.textContent='Your own votes are already saved. Choose another reviewer’s reply.';
                    return;
                }
                next=next.filter(r=>!ids.has(r.batch)).concat(rows);
                if (next.length>limit) {
                    note.textContent='The collection holds 128 ratings. Export it before starting another.';
                    return;
                }
            }
            await store(next);
        } catch { note.textContent='Choose a TapeDeck ratings file for these same clips and analysis window.'; }
        finally { busy=false; update(); }
    };
    function reload() {
        busy=true;
        update();
        ratingStorage(key,desktop,undefined,true).then(rows=>{
        group=rows||[]; busy=false; update();
        }).catch(()=>{ note.textContent='Cannot open the local collection. Reopen the comparison to retry.'; });
    }
    reload();
    return {update,reload};
}

export function mountRatings(host, saveRows) {
    let current = null, run = 0, serial = 0;
    let runs = new WeakMap();
    const entries = [];
    const panel = add(host,'details','ratings');
    const summary = add(panel,'summary');
    const target = add(panel,'p','ratings-target');
    const label = add(panel,'label','ratings-field','Rate B against A ');
    const select = add(label,'select');
    for (const [value,name] of types) add(select,'option','',name).value = value;
    const scale = add(panel,'div','ratings-scale');
    scale.setAttribute('role','group');
    scale.setAttribute('aria-label','Your quality rating, 1 to 5');
    const choices = grades.map((name,i) => {
        const key = button(scale,'',() => record(i+1));
        key.setAttribute('aria-label',(i+1)+' '+name);
        add(key,'strong','',String(i+1));
        add(key,'span','',name);
        return key;
    });
    const note = add(panel,'p','ratings-note');
    note.setAttribute('role','status');
    const review = add(panel,'details');
    add(review,'summary','','Rating history');
    const history = add(review,'ol','ratings-history');
    const actions = add(panel,'div','ratings-actions');
    const undo = button(actions,'Undo last',() => {
        if (!entries.length) return;
        const last = entries.pop();
        changed('Removed rating #'+last.rating_id+'.');
    });
    const save = button(actions,'Save ratings CSV',() => {
        if (!entries.length) return;
        // Only validated numbers, empty cells and fixed labels enter the CSV.
        const rows = entries.map(row => Object.values(row).join(','));
        saveRows([Object.keys(entries[0]).join(','),...rows],'videobench-ratings.csv');
    });
    const erase = button(actions,'Clear ratings',() => {
        entries.length = 0;
        changed('Ratings cleared.');
    });
    const exchange=add(panel,'div','ratings-sharing');

    function changed(message) {
        refresh(message);
        if (!current?.book) return;
        const {book}=current;
        book.update?.();
        const revision=++book.revision;
        const rows=book.rows();
        note.textContent=message+' Saving…';
        const report=text=>{
            if (current?.book===book && book.revision===revision) note.textContent=message+' '+text;
        };
        ratingStorage(book.key,book.desktop,rows).then(()=>report('Saved on this device.'),
            ()=>report('Could not save on this device. Export a copy before leaving.'));
    }

    function refresh(message) {
        const n = entries.length;
        host.hidden = !current && !n;
        target.hidden = label.hidden = scale.hidden = !current;
        summary.textContent = 'Your ratings · '+n;
        note.textContent = n === limit ? '128 ratings saved. Export before clearing or undo the last rating.' : message;
        for (const choice of choices) choice.disabled = !current || current.loading || n === limit;
        undo.disabled = save.disabled = erase.disabled = !n || !!current?.loading;
        review.hidden = !n;
        history.replaceChildren();
        for (const row of entries) {
            const at = row.pair_number ? ' · pair '+row.pair_number : row.originalPair?' · previous preview '+(row.a_time_us/1e6).toFixed(3)+' s':'';
            add(history,'li','','#'+row.rating_id+' · A'+row.reference_id+' / B'+row.encode_id+
                ' · run '+row.run_id+at+' · '+types.get(row.test_type)+' '+row.score_1_to_5+'/5');
        }
    }

    function record(score) {
        if (!current || current.loading || entries.length === limit || !types.has(select.value)) return;
        const row = {rating_id:++serial,...current.selection,...position(current),
            test_type:select.value,score_1_to_5:score,label:grades[score-1]};
        entries.push(row);
        changed('#'+serial+' · '+types.get(row.test_type)+' '+score+'/5'+
            (row.pair_number ? ' · pair '+row.pair_number : '')+'.');
    }

    function hide() {
        if (current?.persistent) entries.length=0;
        exchange.replaceChildren();
        current = null;
        target.textContent = '';
        review.open = panel.open = false;
        refresh('These ratings are available for export.');
    }

    function snapshot() {
        if (!current) return [];
        return entries.filter(row => row.run_id === current.selection.run_id && !row.originalPair)
            .map(row => ({type:row.test_type, score:row.score_1_to_5, pair:row.pair_number}));
    }

    async function show(result, context, votes = []) {
        hide();
        const {reference,encode,slot,count,span} = context;
        const {starts,sequences,pairs,metadata,skipped,truncated,partial} = result;
        const length = span === null ? '' : Math.round(span*1e6);
        if (![reference,encode,slot,count,starts.a,starts.b].every(integer) ||
            !slot || slot > count || (span !== null && (!Number.isFinite(span) || !integer(length) || !length)) ||
            !sequences[0]?.length || !sequences[1]?.length || metadata?.some(m => m?.remote)) return;
        // The same pairs reappear when switching encodes. Keep the run number
        // and any subsequent edits to its votes, without replaying a saved vote.
        const prior = runs.get(pairs);
        const returning = prior?.reference === reference && prior.encode === encode;
        const id = returning ? prior.id : ++run;
        runs.set(pairs,{id,reference,encode});
        const active=current = {sequences,pairs,persistent:!!context.key,loading:!!context.key,selection:{
            run_id:id,reference_id:reference,encode_id:encode,encode_slot:slot,encode_count:count,
            variant:typeof context.variant === 'string' && /^VB0[1-6]$/.test(context.variant) ? context.variant : '',
            a_start_us:starts.a,b_start_us:starts.b,requested_span_us:length,
            a_capture_warning:flag(skipped[0]),b_capture_warning:flag(skipped[1]),
            a_truncated:flag(truncated[0]),b_truncated:flag(truncated[1]),
            a_partial:flag(partial[0]),b_partial:flag(partial[1]),
            seek_preview:flag(result.seek),identical_files:flag(result.identical),
            a_overview:flag(metadata?.[0]?.overview),b_overview:flag(metadata?.[1]?.overview),
        }};
        panel.open=true;
        target.textContent = 'Encode '+slot+' of '+count+' · A'+reference+' / B'+encode+' · run '+id;
        let message='Ratings stay in this window. Save a tape or export before closing.';
        if (context.key) {
            entries.length=0;
            serial=0;
            refresh('Checking for your saved ratings…');
            try {
                const key=await context.key;
                if (active!==current) return;
                const data=await ratingStorage(key,context.desktop);
                if (active!==current) return;
                const batch=data?.[0]?.batch??newBatch();
                active.book={key,desktop:context.desktop,revision:0,rows:()=>entries.map(r=>({
                    type:r.test_type,score:r.score_1_to_5,pair:r.pair_number||r.originalPair||null,
                    a:r.a_time_us===''?null:r.a_time_us,b:r.b_time_us===''?null:r.b_time_us,batch
                }))};
                if (data!==null) votes=data;
                message=data?.length?'Your ratings were restored from this device.':'Ratings save automatically on this device.';
            } catch {
                if (active!==current) return;
                message='Autosave unavailable. Save a tape or export before closing.';
            }
            active.loading=false;
        }
        // Reconstruct CSV fields from this comparison. Never copy exported
        // labels, clocks, source IDs or free text into the ratings ledger.
        if ((!returning || context.key) && Array.isArray(votes)) for (const vote of votes.slice(0,limit)) {
            if (entries.length === limit) break;
            if (!types.has(vote?.type) || !integer(vote.score) || vote.score<1 || vote.score>grades.length ||
                (vote.pair!=null && (!integer(vote.pair) || !vote.pair || vote.pair>16000))) continue;
            let location=position(current,vote.pair);
            if (integer(vote.a) && integer(vote.b) &&
                (location.a_time_us!==vote.a || location.b_time_us!==vote.b)) {
                // Presentation sampling may differ on replay. Never attach a
                // historical vote to a different pair just because it has the same index.
                const i=pairs.findIndex(p=>sequences[0][p.reference]?.timeUs===vote.a &&
                    sequences[1][p.candidate]?.timeUs===vote.b);
                location={pair_number:i<0?'':i+1,a_time_us:vote.a,b_time_us:vote.b};
                if (i<0) message='Some rated times are outside this preview. Their original clocks stay in history.';
            } else if (vote.pair && !location.pair_number) continue;
            const row={rating_id:++serial,...current.selection,...location,
                test_type:vote.type,score_1_to_5:vote.score,label:grades[vote.score-1]};
            if (!location.pair_number && vote.pair) Object.defineProperty(row,'originalPair',{value:vote.pair});
            entries.push(row);
        }
        if (active.book) Object.assign(active.book,ratingExchange(exchange,active.book.key,context.desktop,active.book.rows));
        refresh(message);
    }

    function clear() {
        entries.length = 0;
        runs = new WeakMap();
        run = serial = 0;
        select.value = 'overall';
        hide();
    }
    clear();
    return {show,hide,clear,snapshot,key:()=>current?.book?.key,refreshCollection:()=>current?.book?.reload?.()};
}

// Blind trials have their own ledger. Only the two current, measured files
// can provide pictures. The main player never switches decks during a trial.

function blindSource(file,mime) {
    const video=document.createElement('video');
    video.muted=video.playsInline=true;
    video.preload='auto';
    const url=URL.createObjectURL(file.slice(0,file.size,mime));
    video.src=url;
    function waitFor(event,signal) {
        return new Promise((resolve,reject)=>{
            const done=()=>{
                clearTimeout(timer);
                signal.removeEventListener('abort',fail);
                video.removeEventListener('error',fail);
                video.removeEventListener(event,pass);
            };
            const fail=()=>{done();reject(new Error('Preview unavailable'));};
            const pass=()=>{done();resolve();};
            const timer=setTimeout(fail,10000);
            video.addEventListener(event,pass);
            video.addEventListener('error',fail);
            signal.addEventListener('abort',fail);
            if (signal.aborted || video.error) fail();
        });
    }
    return {
        video,
        async seek(us,signal) {
            if (video.readyState<1) await waitFor('loadedmetadata',signal);
            const t=us/1e6;
            if (signal.aborted || !Number.isFinite(video.duration) || t>=video.duration) throw Error();
            // MP4 timestamps can be rounded by a fraction of a microsecond.
            // Seek just inside this picture, without changing the saved map.
            const target=t+Math.min(.0001,(video.duration-t)/2);
            video.currentTime=target;
            if (video.seeking) await waitFor('seeked',signal);
            if (video.readyState<2) await waitFor('loadeddata',signal);
            if (video.seeking || signal.aborted || !video.videoWidth || !video.videoHeight ||
                Math.abs(video.currentTime-target)>.002) throw Error();
        },
        release() {
            video.removeAttribute('src');
            video.load();
            URL.revokeObjectURL(url);
        }
    };
}

const clockText=us=>(us/1e6).toFixed(6)+' s';
const msText=ms=>ms===null?'unknown':(ms/1000).toFixed(3)+' s';
const errorText=n=>n===null?'unknown':n.toFixed(3);
const scoreText=v=>v.label+' → B'+v.slot+' · '+v.score+'/5';

// Each boundary is on the original timeline. Saved votes are associated
// with that timeline even if the reviewer later moves a boundary.
export function reviewScenes(rows,marks) {
    const scenes=[];
    let start=0;
    for (let i=1;i<=rows.length;i++) {
        if (i<rows.length && !marks.has(rows[i].a)) continue;
        const section=rows.slice(start,i);
        scenes.push({firstUs:section[0].a,lastUs:section.at(-1).a,tracks:blindSummary(section)});
        start=i;
    }
    return scenes;
}

function revealReview(host,review) {
    host.replaceChildren();
    add(host,'h3','','Your ratings');
    for (let i=0;i<review.votes.length;i+=2) {
        const x=review.votes[i],y=review.votes[i+1];
        const card=add(host,'article');
        add(card,'strong','','Round '+x.round+' · Reference '+clockText(x.aUs));
        add(card,'div','',scoreText(x)+'  /  '+scoreText(y)+(x.score===y.score?' · Tie':''));
        if (x.note) add(card,'p','blind-comment',x.note);
    }
    add(host,'h3','','Measured outputs');
    for (const [i,t] of review.tracks.entries()) {
        const card=add(host,'article');
        add(card,'strong','','B'+(i+1)+' · '+t.setting);
        add(card,'div','',t.bytes.toLocaleString()+' bytes · '+(t.fileKbps===null?'Unknown rate':
            t.fileKbps.toFixed(1)+' kb/s overall')+' · Encode time '+msText(t.elapsedMs));
    }
    add(host,'p','blind-hint','Size, file bitrate and time describe each whole encode. Browser time includes local decoding and verification. Mac time covers the FFmpeg job.');
    add(host,'h3','','Scene measurements');
    for (const [i,scene] of review.scenes.entries()) {
        const card=add(host,'article');
        add(card,'strong','','Scene '+(i+1)+' · '+clockText(scene.firstUs)+' – '+clockText(scene.lastUs));
        for (const [j,t] of scene.tracks.entries())
            add(card,'div','','B'+(j+1)+' · '+t.matched+'/'+t.total+' covered · RGB MSE '+errorText(t.mse));
        add(card,'small','',scene.tracks[0].common+' shared reference positions');
    }
    add(host,'p','blind-hint','Coverage counts matched pictures on the combined reference timeline. Lower preview RGB mean squared error is better. Only shared pictures contribute. '+(review.warnings?'Check capture warnings before interpreting these values.':''));
    add(host,'h3','','Check a budget');
    const form=add(host,'div','blind-controls');
    const mode=add(form,'select');
    mode.setAttribute('aria-label','Measurement to limit');
    for (const [name,key] of [['File rate · kb/s','fileKbps'],['Encode time · s','seconds'],['Preview RGB MSE','mse']])
        add(mode,'option','',name).value=key;
    const max=add(form,'input');
    Object.assign(max,{type:'number',min:'0',step:'any',placeholder:'Maximum'});
    max.setAttribute('aria-label','Maximum acceptable value');
    const check=add(host,'p','blind-hint');
    check.setAttribute('role','status');
    function assess() {
        const bound=max.valueAsNumber;
        review.budget=Number.isFinite(bound) && bound>=0?{measurement:mode.value,maximum:bound}:null;
        check.textContent=!(Number.isFinite(bound) && bound>=0)?'Enter a limit to check these two measured encodes.':
            review.tracks.map((t,i)=>{
                const value=mode.value==='seconds' ? (t.elapsedMs===null?null:t.elapsedMs/1000) : t[mode.value];
                return 'B'+(i+1)+' · '+(value===null?'Unknown':value<=bound?'Meets limit':'Over limit');
            }).join('   /   ');
    }
    if (review.budget) {
        mode.value=review.budget.measurement;
        max.value=String(review.budget.maximum);
    }
    mode.onchange=()=>{max.value='';assess();};
    max.oninput=assess;
    assess();
}

export function mountBlindReview({$,identify,stop}) {
    const el=id=>$('blind-'+id);
    $('review-ratings').onclick=()=>{
        $('tab-ratings').click();
        (el('open').disabled?$('tab-ratings'):el('open')).focus();
    };
    const dialog=el('review'), monitor=el('screen'), scrub=el('scrub');
    const labels=['x','y'];
    const scales=labels.map((key,i)=>{
        const scale=el('score-'+key);
        add(scale,'strong','',key.toUpperCase());
        return grades.map((name,j)=>{
            const option=button(scale,String(j+1),()=>{scores[i]=j+1;controls();});
            option.setAttribute('aria-label',key.toUpperCase()+' · '+(j+1)+' '+name);
            return option;
        });
    });
    let tracks=null, timeline=null, votes=[], sources=[], marks=new Set(), revealed=null;
    let position=0, shared=0, order, seen, scores, request, ready=false, saved=false;
    let durations=[null,null];
    function release() {
        request?.abort();
        for (const source of sources) source.release();
        sources=[];
        monitor.width=0;
        el('note').value='';
        el('results').replaceChildren();
    }
    function update(pair,busy) {
        el('entry').hidden=!pair;
        if (!tracks && !pair) return;
        el('open').disabled=true;
        if (!pair || !tracks || pair.some((t,i)=>t.file!==tracks[i].file || t.outcome!==tracks[i].outcome)) {
            if (dialog.open) dialog.close();
            release();
            tracks=pair;
            durations=[null,null];
            timeline=pair && blindTimeline(pair.map(t=>t.outcome));
            votes=[];
            marks=new Set();
            revealed=null;
            position=timeline?.rows.findIndex(r=>r.common) ?? -1;
            shared=timeline?.rows.filter(r=>r.common).length ?? 0;
        }
        if (!pair) return;
        el('open').disabled=busy || !shared;
        el('open').textContent=revealed?'Review scores':'Compare blind';
        const missing=pair.flatMap((t,i)=>t.outcome?[]:['B'+(i+1)]);
        el('guide').textContent=missing.length?'Compare '+missing.join(' and ')+' with A first.':
            !timeline?'Recheck both encodes to refresh their measurements.':
            !shared?'No shared reference pictures. Check start times.':
            shared+' shared pictures · '+(votes.length?votes.length/2+(votes.length===2?' round saved':' rounds saved'):'Rate X and Y');
    }
    function controls() {
        const full=votes.length>=limit;
        for (const [i,key] of labels.entries()) {
            el(key).disabled=!ready;
            scales[i].forEach((btn,j)=>{
                btn.disabled=!ready || !seen[i] || saved || full;
                btn.setAttribute('aria-pressed',String(scores[i]===j+1));
            });
        }
        el('note').disabled=!ready || saved || full;
        el('save').disabled=!ready || saved || full || !scores.every(Boolean);
        el('repeat').disabled=!saved || full;
        el('reveal').disabled=!votes.length || (!saved && (scores.some(Boolean) || !!el('note').value));
        el('round').textContent='Round '+(votes.length/2+(saved || full?0:1))+' · '+votes.length/2+' saved';
        if (ready) el('instruction').textContent=full?'Review limit reached. Reveal and export your ratings.':
            saved?'Ratings saved. Repeat, move to another picture or reveal.':
            !seen[1]?'View Y too, then score both pictures.':'Rate each picture from 1 to 5.';
    }
    function display(i) {
        if (!ready) return;
        const video=sources[order[i]].video;
        const factor=Math.min(1,1920/Math.max(video.videoWidth,video.videoHeight));
        monitor.width=Math.round(factor*video.videoWidth);
        monitor.height=Math.round(factor*video.videoHeight);
        monitor.getContext('2d',{alpha:false}).drawImage(video,0,0,monitor.width,monitor.height);
        seen[i]=true;
        el('badge').textContent=labels[i].toUpperCase();
        labels.forEach((key,j)=>el(key).setAttribute('aria-pressed',String(i===j)));
        controls();
    }
    async function move(index) {
        const row=timeline?.rows[index];
        if (!row) return;
        request?.abort();
        request=new AbortController();
        const {signal}=request;
        position=index;
        scrub.value=String(index);
        saved=ready=false;
        seen=[false,false];
        scores=[0,0];
        order=crypto.getRandomValues(new Uint8Array(1))[0]&1?[1,0]:[0,1];
        el('note').value='';
        el('badge').textContent='';
        monitor.width=0;
        el('clock').textContent='Reference '+clockText(row.a)+' · '+(index+1)+' / '+timeline.rows.length;
        scrub.setAttribute('aria-valuetext',clockText(row.a));
        el('prev').disabled=index===0;
        el('next').disabled=index===timeline.rows.length-1;
        el('skip').hidden=row.common;
        el('mark').disabled=!index || (marks.size>=64 && !marks.has(row.a));
        el('mark').textContent=marks.has(row.a)?'Remove scene start':'Mark scene start';
        labels.forEach(k=>el(k).setAttribute('aria-pressed','false'));
        controls();
        if (!row.common) {
            el('instruction').textContent='No shared match here. This point cannot be scored.';
            return;
        }
        el('instruction').textContent='Loading both pictures…';
        try {
            if (!sources.length) {
                const types=await Promise.all(tracks.map(t=>identify(t.file,'Encode')));
                if (signal.aborted) return;
                sources=tracks.map((t,i)=>blindSource(t.file,types[i]));
            }
            await Promise.all(sources.map((s,i)=>s.seek(row.b[i],signal)));
            if (signal.aborted) return;
            durations=sources.map(s=>s.video.duration);
            ready=true;
            display(0);
        } catch {
            if (signal.aborted) return;
            ready=false;
            el('instruction').textContent='Could not show both pictures here. Try another position or a supported local encode.';
            controls();
        }
    }
    function strip() {
        const chart=el('strip'), ctx=chart.getContext('2d');
        const w=chart.width, dx=w/timeline.rows.length;
        ctx.fillStyle='#519987';
        ctx.fillRect(0,0,w,chart.height);
        for (const [i,r] of timeline.rows.entries()) if (!r.common) {
            ctx.fillStyle='#ffac71';
            ctx.fillRect(Math.floor(i*dx),0,Math.ceil(dx),chart.height);
        }
        for (const [i,r] of timeline.rows.entries()) if (marks.has(r.a)) {
            ctx.fillStyle='#fff';
            ctx.fillRect(Math.floor(i*dx),0,4,chart.height);
        }
    }
    function showResults() {
        el('session').hidden=true;
        el('results').hidden=el('again').hidden=el('export').hidden=false;
        el('again').textContent='New review';
        revealReview(el('results'),revealed);
        dialog.scrollTop=0;
    }
    el('open').onclick=()=>{
        if (dialog.open || !shared || el('open').disabled) return;
        stop();
        el('session').hidden=!!revealed;
        el('results').hidden=el('again').hidden=el('export').hidden=!revealed;
        dialog.showModal();
        dialog.scrollTop=0;
        if (revealed) return showResults();
        scrub.max=String(timeline.rows.length-1);
        el('coverage').textContent=shared+' shared · '+(timeline.rows.length-shared)+' without a shared match'+
            (timeline.warnings?' · Capture warning':'');
        strip();
        move(position);
    };
    el('close').onclick=()=>dialog.close();
    dialog.onclose=()=>{
        if (dialog.open) return;
        release();
        if (tracks) update(tracks,el('open').disabled);
    };
    for (const [i,key] of labels.entries()) el(key).onclick=()=>display(i);
    el('prev').onclick=()=>move(position-1);
    el('next').onclick=()=>move(position+1);
    scrub.oninput=()=>move(scrub.valueAsNumber);
    el('note').oninput=controls;
    el('skip').onclick=()=>{
        const next=timeline.rows.findIndex((r,i)=>r.common && i>position);
        move(next<0?timeline.rows.findIndex(r=>r.common):next);
    };
    el('mark').onclick=()=>{
        const a=timeline.rows[position].a;
        if (marks.has(a)) marks.delete(a);
        else marks.add(a);
        strip();
        el('mark').textContent=marks.has(a)?'Remove scene start':'Mark scene start';
    };
    el('save').onclick=()=>{
        if (el('save').disabled) return;
        const row=timeline.rows[position],round=votes.length/2+1;
        for (const [i,slot] of order.entries()) votes.push({round,label:labels[i].toUpperCase(),
            slot:slot+1,aUs:row.a,bUs:row.b[slot],score:scores[i],note:el('note').value.trim().slice(0,400)});
        saved=true;
        controls();
    };
    el('repeat').onclick=()=>move(position);
    el('reveal').onclick=()=>{
        if (el('reveal').disabled) return;
        const totals=blindSummary(timeline.rows);
        revealed={format:'groovy-blind/1',votes,warnings:timeline.warnings,
            scenes:reviewScenes(timeline.rows,marks),tracks:tracks.map((t,i)=>{
                const duration=durations[i];
                return {...totals[i],slot:i+1,setting:t.setting,bytes:t.file.size,
                    elapsedMs:integer(t.elapsedMs)?t.elapsedMs:null,
                    fileKbps:Number.isFinite(duration) && duration>0?t.file.size*.008/duration:null};
            })};
        release();
        showResults();
    };
    el('again').onclick=()=>{
        if (!revealed || !dialog.open) return;
        // Begin again only after the reviewer has chosen what to keep.
        if (el('again').textContent!=='Discard and restart') {
            el('again').textContent='Discard and restart';
            return;
        }
        votes=[];
        revealed=null;
        el('results').replaceChildren();
        el('results').hidden=el('again').hidden=el('export').hidden=true;
        el('session').hidden=false;
        dialog.scrollTop=0;
        move(position);
    };
    el('export').onclick=()=>{
        if (!revealed) return;
        el('again').textContent='New review';
        const link=document.createElement('a');
        link.href=URL.createObjectURL(new Blob([JSON.stringify(revealed,null,2)+'\n'],{type:'application/json'}));
        link.download='videobench-blind-review.json';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    };
    return {update};
}

// Prepare a local handoff only. Neither the copy nor the operator's choices
// leave this dialog unless a specific local download is approved.
export function mountDelivery({$,stop,metadata}) {
    const el=id=>$('delivery-'+id);
    const dialog=el('view'), approve=el('approve'), text=el('copy'), fields=el('checks');
    let tracks=null, request=null, rows=null, approved=null;
    // Keep edited drafts with the exact copy they describe.
    const drafts=['',''];
    let slot=0;
    function update(pair,busy) {
        el('entry').hidden=!pair;
        el('open').disabled=!pair || busy;
        if (!pair || !tracks || pair.some((t,i)=>t.file!==tracks[i].file || t.outcome!==tracks[i].outcome)) {
            if (dialog.open) dialog.close();
            tracks=pair;
        }
    }
    function resetApproval() {
        approved=null;
        approve.checked=false;
        el('media').disabled=el('save').disabled=true;
    }
    function goal() {
        const size=el('size');
        return {shape:el('shape').value,needAudio:el('audio').checked,needCaptions:el('captions').checked,
            maxMiB:!size.value && !size.validity.badInput ? null : size.valueAsNumber};
    }
    function report() {
        resetApproval();
        el('advice').textContent='';
        fields.replaceChildren();
        const i=Number(el('slot').value);
        const rules=goal();
        approve.disabled=el('draft').disabled=el('suggest').disabled=!rows || !el('size').validity.valid;
        if (!rows) return;
        for (const [j,{evidence,warnings}] of rows.entries()) {
            const check=renditionCheck(evidence,rules);
            const card=add(fields,'article',i===j?'selected':'');
            add(card,'strong','','B'+(j+1)+' · '+tracks[j].setting+(i===j?' · Selected':''));
            for (const line of check.lines.slice(0,-1)) add(card,'p',line.startsWith('Check')?'issue':'',line);
            if (warnings) add(card,'p','issue','Capture warning · Check the original.');
        }
        const {evidence,sha256,warnings}=rows[i];
        const ok=renditionCheck(evidence,rules).ready && !warnings;
        el('state').textContent='B'+(i+1)+' · '+sha256.slice(0,12)+' · '+
            (!el('size').validity.valid?'Choose a positive size limit.':ok?'Local checks passed. Review playback before sharing.':
            'Review the flagged items. You can still save a local copy.');
    }
    async function inspect(pair,signal) {
        const timeline=blindTimeline(pair.map(t=>t.outcome));
        const totals=timeline && blindSummary(timeline.rows);
        const outputs=[];
        for (const [i,t] of pair.entries()) {
            if (signal.aborted || t.file.size>64*1024*1024) throw Error();
            const info=await metadata(t.file,signal);
            const hash=await crypto.subtle.digest('SHA-256',await t.file.arrayBuffer());
            const sha256=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
            const summary=totals?.[i];
            outputs.push({sha256,warnings:!!timeline?.warnings,evidence:{
                width:info.width,height:info.height,hasAudio:info.hasAudio,hasCaptions:info.hasCaptions,
                fileBytes:t.file.size,elapsedMs:integer(t.elapsedMs)?t.elapsedMs:null,
                matched:summary?.matched??null,samples:summary?.total??null,
                shared:summary?.common??null,commonMse:summary?.mse??null
            }});
        }
        if (signal.aborted || !dialog.open || pair!==tracks) return;
        rows=outputs;
        report();
    }
    el('open').onclick=()=>{
        if (dialog.open || !tracks || el('open').disabled) return;
        stop();
        request?.abort();
        request=new AbortController();
        const {signal}=request;
        rows=null;
        report();
        el('state').textContent='Checking both MP4 files locally…';
        dialog.showModal();
        dialog.scrollTop=0;
        inspect(tracks,signal).catch(()=>{
            if (!signal.aborted && dialog.open)
                el('state').textContent='Could not verify both local files. Reopen the original tape or encode a new pair.';
        });
    };
    el('close').onclick=()=>dialog.close();
    dialog.onclose=()=>{
        if (dialog.open) return;
        request?.abort();
        rows=null;
        resetApproval();
        fields.replaceChildren();
        text.value=el('advice').textContent=el('state').textContent='';
        el('slot').value='0';
        drafts.fill('');
        slot=0;
    };
    for (const key of ['shape','size','audio','captions']) el(key).oninput=report;
    el('slot').oninput=()=>{
        drafts[slot]=text.value;
        slot=Number(el('slot').value);
        text.value=drafts[slot];
        report();
    };
    text.oninput=resetApproval;
    el('suggest').onclick=()=>{
        if (!rows) return;
        const limits=goal();
        // A transparent local rule: among matching, measured copies, show
        // the smaller one and the observed error. Never change the deck.
        const candidates=rows.map((r,i)=>({...r,i})).filter(r=>!r.warnings &&
            renditionCheck(r.evidence,limits).ready).sort((a,b)=>a.evidence.fileBytes-b.evidence.fileBytes);
        let advice;
        if (candidates.length) {
            const {i,evidence}=candidates[0];
            advice='B'+(i+1)+' · '+tracks[i].setting+' gives the smallest copy passing these checks. '+
                'Preview RGB MSE '+errorText(evidence.commonMse)+'. Compare blind before choosing.';
        } else {
            const shape={wide:'16:9',vertical:'9:16',square:'1:1'}[limits.shape];
            const ideas=[];
            if (rows.every(r=>r.evidence.matched===null)) ideas.push('Compare both copies against A');
            if (rows.every(r=>r.evidence.matched<r.evidence.samples || r.warnings))
                ideas.push('Inspect missing matches and capture warnings');
            if (rows.every(r=>r.evidence.width/r.evidence.height!==({wide:16/9,vertical:9/16,square:1})[limits.shape]))
                ideas.push('Reframe to '+shape+' without stretching');
            if (limits.needAudio && rows.every(r=>!r.evidence.hasAudio)) ideas.push('Choose AAC on Mac');
            if (limits.needCaptions && rows.every(r=>!r.evidence.hasCaptions)) ideas.push('Prepare a separate caption track');
            if (limits.maxMiB && rows.every(r=>r.evidence.fileBytes>limits.maxMiB*1048576))
                ideas.push('Try a lower target bitrate and measure the new file');
            advice=ideas.length?ideas.join('. ')+'.':'Review the flagged items on each copy.';
        }
        el('advice').textContent='LLM AI 🧠 · Local rules · '+advice;
    };
    el('draft').onclick=()=>{
        if (!rows) return;
        const shape=el('shape').value;
        const {width,height,fileBytes}=rows[Number(el('slot').value)].evidence;
        const fact=width+' × '+height+' · '+(fileBytes/1048576).toFixed(2)+' MiB';
        const copy=draftCaption(text.value,shape);
        resetApproval();
        if (!copy) {el('advice').textContent='Write a short description first.';text.focus();return;}
        const draft=copy.endsWith(fact)?copy:copy+'\n\n'+fact;
        if (draft.length>text.maxLength) {el('advice').textContent='Shorten your text to leave room for the measurements.';return;}
        text.value=draft;
        el('advice').textContent='LLM AI 🧠 · Draft from your words and measured file details. Review or edit it before saving.';
    };
    function receipt() {
        const i=Number(el('slot').value);
        const row=rows[i];
        const limits=goal();
        return JSON.stringify({format:'groovy-rendition/1',slot:i+1,setting:tracks[i].setting,
            goal:limits,copy:text.value,...row,checks:renditionCheck(row.evidence,limits).lines,scope:'local-only'},null,2);
    }
    approve.onchange=()=>{
        if (!approve.checked || !rows || approve.disabled || !dialog.open) return resetApproval();
        approved=receipt();
        el('save').disabled=el('media').disabled=false;
    };
    function save(media) {
        if (!dialog.open || !rows || !approve.checked || approved!==receipt()) return resetApproval();
        const i=Number(el('slot').value);
        const blob=media?tracks[i].file:new Blob([approved+'\n'],{type:'application/json'});
        const link=document.createElement('a');
        link.download='VideoBench-B'+(i+1)+'-'+rows[i].sha256.slice(0,12)+(media?'.mp4':'.json');
        link.href=URL.createObjectURL(blob);
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }
    el('media').onclick=()=>save(true);
    el('save').onclick=()=>save(false);
    return {update};
}
