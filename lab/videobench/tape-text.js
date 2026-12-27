// SPDX-License-Identifier: LGPL-2.1-or-later
// One reader per tape. The graph inspector can change its PID independently.
// Only a deliberate review burn-in can copy text. Keep it out of snapshots,
// scores and the model context.
const sides=['a','b'];
const el=id=>document.getElementById('text-'+id);
const seconds=t=>(t/90000).toFixed(3)+' s';
const delta=n=>(n>0?'+':'')+Number((n/90).toFixed(2))+' ms';
function after(rows,t) {
    let lo=0,hi=rows.length;
    while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if (rows[mid].pts<=t) lo=mid+1;
        else hi=mid;
    }
    return lo;
}
const pictureTicks=us=>us==null?null:Math.round(us*9/100);
function cueAt(track,end,t) {
    if (!track || t==null || t>end) return null;
    return track.cues[after(track.cues,t)-1];
}

function draw(canvas,track,cue,overlay) {
    // The picture overlay disappears on a clear. An open page monitor
    // stays in place and displays an empty page until the next cue.
    canvas.hidden=overlay && !cue?.text;
    const ctx=canvas.getContext('2d');
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if (!cue?.text) return;
    const ttx=track.kind==='teletext', analog=track.kind==='608';
    const w=canvas.width,h=canvas.height, cols=ttx?40:analog?32:42;
    const dx=w*.92/cols,dy=h*.90/(ttx?24:15);
    const rgb=['#000','#f44','#0f0','#ff0','#55f','#f0f','#0ff','#fff'];
    ctx.textBaseline='top';
    for (const {row,col,style,text} of cue.rows) {
        const x=.04*w+col*dx,y=.05*h+(row-1)*dy;
        const width=ttx && style&128?2*dx:dx, height=ttx && style&64?2*dy:dy;
        const italic=!ttx && (analog?(style&7)===7:style&64);
        ctx.font=(italic?'italic ':'')+'bold '+Math.min(height*.96,width*1.65)+'px monospace';
        ctx.fillStyle=ttx?rgb[(style>>3)&7]:overlay?'#000e':'#000';
        ctx.fillRect(x-1,y,text.length*width+2,height);
        ctx.fillStyle=ttx?rgb[style&7]:analog?['white','lime','#55f','cyan','red','yellow','magenta','white'][style&7]:
            'rgb('+[4,2,0].map(b=>85*((style>>b)&3)).join(',')+')';
        for(let i=0;i<text.length;i++)ctx.fillText(text[i],x+i*width,y,width);
        if (!ttx && (style&(analog?8:128))) ctx.fillRect(x,y+height-3,width*text.length,2);
    }
}

// Monitor only. Reflow the two services into labeled bands so identically
// positioned cues cannot cover each other. The page views retain full layout.
function drawBoth(canvas,messages) {
    const ctx=canvas.getContext('2d'), w=canvas.width, h=canvas.height;
    canvas.hidden=false;
    ctx.clearRect(0,0,w,h);
    ctx.save();
    ctx.font='bold 42px system-ui, sans-serif';
    ctx.textBaseline='middle';
    const width=w-116;
    function wrap(text) {
        const lines=[];
        let line='';
        for (const c of text.trim().replace(/\s+/g,' ')) {
            if (ctx.measureText(line+c).width>width) {
                if (lines.length) return [...lines,line.trimEnd()+'…'];
                const split=line.lastIndexOf(' ')+1 || line.length;
                lines.push(line.slice(0,split).trimEnd());
                line=line.slice(split);
            }
            line+=c;
        }
        return [...lines,line.trimStart()];
    }
    const bands=messages.map(wrap);
    let y=h-22-bands.reduce((height,lines)=>height+lines.length*50+16,0);
    bands.forEach((lines,i)=>{
        const height=lines.length*50+10;
        ctx.fillStyle='#03080eed';
        ctx.fillRect(16,y,w-32,height);
        ctx.fillStyle=i?'#ffbe93':'#9cebd6';
        ctx.fillText(i?'B':'A',30,y+height/2);
        ctx.fillStyle='#fff';
        lines.forEach((line,n)=>ctx.fillText(line,82,y+30+n*50,width));
        y+=height+6;
    });
    ctx.restore();
}

// Compare only unique visible phrases. A repeated line or a damaged screen
// is not a timing anchor. A clear is measurable only at an actual clear.
export function compareChanges(a,b) {
    const unique=track=>{
        const m=new Map();
        for (const cue of track.cues) if (cue.text && !cue.issue)
            m.set(cue.text,m.has(cue.text)?null:cue);
        return m;
    };
    const left=unique(a),right=unique(b), readings=new Map();
    for (const cue of [...a.cues,...b.cues]) {
        if (!cue.issue && (left.get(cue.text)===null || right.get(cue.text)===null))
            readings.set(cue,'Repeated wording · check the times in the transcript.');
    }
    function clear(track,cue) {
        const end=track.cues[after(track.cues,cue.pts)];
        return end && !end.text && !end.issue?end:null;
    }
    for (const [text,x] of left) {
        const y=right.get(text);
        if (!x || !y) continue;
        const start='B − A · Start '+delta(y.pts-x.pts);
        const u=clear(a,x),v=clear(b,y);
        const line=[start,u&&v?'clear '+delta(v.pts-u.pts):'clear unverified'];
        if (a.kind===b.kind) {
            const changes=[];
            if (x.rows.length!==y.rows.length || x.rows.some((r,i)=>
                r.row!==y.rows[i].row || r.col!==y.rows[i].col)) changes.push('placement or runs');
            if (x.rows.length!==y.rows.length || x.rows.some((r,i)=>r.style!==y.rows[i].style))
                changes.push('style');
            line.push(changes.length?'Check '+changes.join(' and '):'Same placement and style');
        }
        for (const cue of [x,y,u,v]) if (cue) readings.set(cue,line.join(' · '));
    }
    return readings;
}

// Compare complete scans by service and screen order. Leave timing to
// compareChanges and keep decoded wording and reader messages out of rows.
export function compareServices(a,b) {
    if (![a,b].every(s=>Array.isArray(s?.tracks) && Array.isArray(s.warnings))) return [];
    function index(scan) {
        const entries=new Map();
        for (const t of scan.tracks) {
            let service;
            if (t.kind==='teletext' && Number.isInteger(t.page) && t.page>=100 && t.page<=899)
                service='Page '+t.page;
            else if (typeof t.id==='string' && t.kind==='608' && /^CC[1-4]$/.test(t.id))
                service=t.id;
            else if (typeof t.id==='string' && t.kind==='708' && /^S([1-9]|[1-5][0-9]|6[0-3])$/.test(t.id))
                service='708 '+t.id;
            else continue;
            if (entries.has(service)) {
                entries.get(service).duplicate=true;
                continue;
            }
            let cues=0, clears=0, interrupted=false;
            for (const cue of t.cues) {
                if (cue.issue) interrupted=true;
                else if (cue.text) cues++;
                else clears++;
            }
            entries.set(service,{track:t,cues,clears,interrupted});
        }
        return entries;
    }
    function counts(x) {
        if (!x || x.duplicate) return '—';
        return x.cues+(x.cues===1?' cue':' cues')+' · '+x.clears+(x.clears===1?' clear':' clears');
    }
    function compare(x,y) {
        const check=note=>['check',note];
        if (x?.duplicate || y?.duplicate) return check('Multiple tracks share this number.');
        if (x?.interrupted || y?.interrupted) return check('Text was interrupted.');
        if (a.warnings.length || b.warnings.length || x?.track.issues.length || y?.track.issues.length)
            return check('Reader warnings limit comparison.');
        if (!x) return check(y.cues?'Only seen on B.':'No readable cues on B.');
        if (!x.cues) return check('No readable cues on A.');
        if (!y) return ['missing','No service found on B.'];
        if (!y.cues) return check('No readable cues on B.');
        if (x.track.language!==y.track.language) return check('Page language changed.');
        const left=x.track.cues, right=y.track.cues;
        if (left.length!==right.length) return check('Cue or clear count changed.');
        for (let i=0;i<left.length;i++) {
            const u=left[i], v=right[i];
            if (!!u.text!==!!v.text) return check('Cue and clear order changed.');
            if (u.text!==v.text) return check('Wording or cue order changed.');
            if (u.rows.length!==v.rows.length || u.rows.some((r,j)=>{
                const s=v.rows[j];
                return r.row!==s.row || r.col!==s.col || r.text!==s.text || r.style!==s.style;
            })) return check('Layout or style changed.');
        }
        return ['same','Same cues and clears.'];
    }
    const left=index(a), right=index(b);
    return Array.from(new Set([...left.keys(),...right.keys()]),service=>{
        const x=left.get(service), y=right.get(service);
        const [state,note]=compare(x,y);
        return {service,a:counts(x),b:counts(y),state,note};
    });
}

export function mountTapeText({native,seek,selectProgram,stop,onTracksChanged}) {
    const root=document.getElementById('tape-text'),jobs={},times=[null,null];
    const show=el('show'), screen=el('overlay');
    // A sample can open its text panel at a known cue. While the two readers
    // start independently the monitor resets, without an actual picture yet.
    const initial=[null,null];
    let rows=[], readings=new Map(), pos=-1, page=0, painted=null, manual=false, linkedPicture=false;
    const service=k=>el('service-'+k);
    const program=k=>el('program-'+k);
    const track=k=>jobs[k]?.tracks?.find(t=>t.id===service(k).value);
    const error=(k,msg)=>{el('issues-'+k).textContent=msg;};
    // Bind one selected service to its own deck. Never read the live overlay,
    // transcript cursor or the elapsed clock of the exported excerpt.
    function reviewOverlay(k) {
        const job=jobs[k], selected=track(k), i=sides.indexOf(k);
        if (!job?.linked || !selected?.cues.some(c=>c.text && !c.issue)) return null;
        const label=selected.kind==='teletext'?'Page '+selected.page+' · PID '+selected.pid:selected.label;
        return {label,render(canvas,frames) {
            if (jobs[k]!==job || track(k)!==selected || !job.linked) return false;
            const cue=cueAt(selected,job.end,pictureTicks(frames[i]?.timeUs));
            if (!cue?.text || cue.issue) return false;
            draw(canvas,selected,cue,true);
            return true;
        }};
    }
    const write=(k,s)=>{el('status-'+k).textContent=s;};
    const pageSize=10;
    function transcript() {
        if (!el('transcript').open) return;
        const lines=el('lines');
        // Keep the selected button and keyboard focus through a cue change.
        if (lines.firstChild && lines.dataset.start===String(page)) {
            for (const [i,button] of [...lines.children].entries())
                button.setAttribute('aria-current',String(page+i===pos));
            revealLine(lines);
            return;
        }
        lines.dataset.start=String(page);
        lines.toggleAttribute('data-paged',rows.length>pageSize);
        lines.replaceChildren();
        lines.scrollTop=0;
        rows.slice(page,page+pageSize).forEach(({k,cue,pts},i)=>{
            const button=document.createElement('button'),stamp=document.createElement('b');
            button.type='button';
            button.dataset.side=k;
            button.setAttribute('aria-current',String(page+i===pos));
            stamp.textContent=k.toUpperCase()+' '+seconds(pts);
            button.append(stamp,document.createTextNode(cue.issue||cue.text||'Clear'));
            const target=page+i;
            button.onclick=()=>jump(target);
            lines.append(button);
        });
        revealLine(lines);
        el('earlier').disabled=page===0;
        el('later').disabled=page+pageSize>=rows.length;
        el('range').textContent=rows.length?(page+1)+'–'+Math.min(rows.length,page+pageSize)+' of '+rows.length:'';
    }
    function revealLine(lines) {
        // Scroll only the transcript, never the bench or the browser window.
        const current=lines.children[pos-page];
        if (!current || lines.scrollHeight<=lines.clientHeight) return;
        const row=current.getBoundingClientRect(), box=lines.getBoundingClientRect();
        if (row.top<box.top) lines.scrollTop+=row.top-box.top;
        else if (row.bottom>box.bottom) lines.scrollTop+=Math.min(row.top-box.top,row.bottom-box.bottom);
    }
    function paint() {
        if (!rows.length) {
            screen.hidden=true;
            screen.getContext('2d').clearRect(0,0,screen.width,screen.height);
            el('diff').textContent='';
            return;
        }
        const active=sides.map((k,i)=>cueAt(track(k),jobs[k]?.end,times[i]));
        const current=rows[pos];
        if (!manual || !current) {
            const match=active.map(cue=>cue?rowsByCue.get(cue):-1);
            pos=Math.max(...match);
        }
        const k=show.value;
        if (k==='both' && linkedPicture) {
            const messages=active.map((cue,i)=>cue?.issue || cue?.text || (cue?'Clear':
                times[i]==null?'No picture':times[i]>jobs[sides[i]].end?'End of tape':'Waiting for first cue'));
            if (!Array.isArray(painted) || messages.some((text,i)=>text!==painted[i])) {
                drawBoth(screen,messages);
                painted=messages;
            }
        } else {
            const overlay=k && linkedPicture?active[sides.indexOf(k)]:null;
            if (painted!==overlay) {
                draw(screen,track(k),overlay,true);
                painted=overlay;
            }
        }
        if (!root.open || (rendered===pos && sides.every((k,i)=>
            !track(k) || (jobs[k].shown===active[i] && jobs[k].hasClock===(times[i]!=null))))) return;
        sides.forEach((side,i)=>{
            const job=jobs[side], t=track(side), cue=active[i];
            if (!t || (job.shown===cue && (cue || job.hasClock===(times[i]!=null)))) return;
            job.hasClock=times[i]!=null;
            job.shown=cue;
            const label=el('cue-'+side),canvas=el('page-'+side);
            label.textContent=cue?.issue||cue?.text||(cue?'Clear':times[i]===null?'No picture here':'Before first change');
            label.scrollTop=0;
            if (el('layout-'+side).open) draw(canvas,t,cue,false);
        });
        el('prev').disabled=pos<=0;
        el('next').disabled=pos+1>=rows.length;
        el('clock').textContent=pos<0?'Start':rows[pos].k.toUpperCase()+' · '+seconds(rows[pos].pts);
        const [a,b]=active;
        const detail=readings.get(rows[pos]?.cue);
        el('diff').textContent=detail || (a?.issue||b?.issue?'Timing uncertain · check the interruption.':
            a?.text && b?.text ? a.text===b.text?'Same words · timing ambiguous':'Different words on screen':
            'Step through text changes or choose a transcript line.');
        if (rendered!==pos) {
            rendered=pos;
            page=Math.floor(Math.max(pos,0)/pageSize)*pageSize;
            transcript();
        }
    }
    const rowsByCue=new Map();
    let rendered;
    function jump(index) {
        const entry=rows[index];
        if (!entry) return;
        stop();
        initial.fill(null);
        const {pts,k}=entry;
        const linked=jobs[k].linked && pts>=0 && seek(sides.indexOf(k),Math.round(pts*100/9));
        linkedPicture=linked;
        // A cue can fall between two pictures. Step at the exact PTS even
        // when the picture monitor seeks to its nearest retained picture.
        manual=true;
        pos=index;
        if (!linked) times.fill(pts);
        else times[sides.indexOf(k)]=pts;
        el('link').textContent=linked?'Nearest picture · exact text time':'Text only · no linked picture at this time';
        paint();

    }
    el('prev').onclick=()=>jump(pos-1);
    el('next').onclick=()=>jump(pos+1);
    el('earlier').onclick=()=>{page=Math.max(0,page-pageSize);transcript();};
    el('later').onclick=()=>{page+=pageSize;transcript();};
    el('transcript').ontoggle=transcript;
    root.ontoggle=()=>{rendered=null;paint();};
    show.onchange=()=>{painted=false;paint();};
    // Only a completed read of each selected program supplies evidence.
    // Keep this view independent of the playhead and the service pickers.
    function delivery() {
        const panel=el('delivery'), body=el('delivery-rows'), status=el('delivery-status');
        const checks=compareServices(jobs.a,jobs.b);
        panel.hidden=!checks.length;
        body.replaceChildren();
        if (!checks.length) {
            status.textContent='Service check';
            panel.removeAttribute('data-check');
            return;
        }
        const count=checks.filter(item=>item.state!=='same').length;
        status.textContent='Service check · '+(count?count+' to check':checks.length+' consistent');
        panel.toggleAttribute('data-check',count>0);
        for (const item of checks) {
            const row=body.insertRow();
            row.dataset.state=item.state;
            const label=document.createElement('th');
            label.scope='row';
            label.textContent=item.service;
            row.append(label);
            for (const value of [item.a,item.b,item.note]) row.insertCell().textContent=value;
        }
    }
    function rebuild(changed) {
        const selected=show.value;
        show.replaceChildren(new Option('Off',''));
        root.hidden=!jobs.a && !jobs.b;
        rows=[];
        rowsByCue.clear();
        const totals=[];
        for (const k of sides) {
            const job=jobs[k],t=track(k);
            if (!job) continue;
            job.shown=false;
            const total=job.tracks?.length;
            totals.push(k.toUpperCase()+' '+(total??'…'));
            el('layout-'+k).hidden=!t?.cues.length;
            if (!t?.cues.length) {
                el('cue-'+k).textContent='';
                el('page-'+k).hidden=true;
            }
            if (!t) continue;
            const issues=[...new Set([...job.warnings,...t.issues])];
            error(k,issues.join(' · '));
            write(k,t.cues.length?t.cues.length+' changes · '+t.label:'Advertised · no readable text');
            if (job.linked && t.cues.length) show.add(new Option('Tape '+k.toUpperCase(),k));
            for (const cue of t.cues) rows.push({pts:cue.pts,cue,k});
        }
        if (show.length===3) show.add(new Option('A + B','both'));
        if ([...show.options].some(o=>o.value===selected)) show.value=selected;
        show.disabled=show.length<2;
        el('count').textContent=totals.join(' · ');
        rows.sort((x,y)=>x.pts-y.pts);
        rows.forEach(({cue},i)=>rowsByCue.set(cue,i));
        readings=track('a') && track('b')?compareChanges(track('a'),track('b')):new Map();
        el('controls').hidden=!rows.length;
        el('link').textContent=show.disabled?'Text review only':linkedPicture?
            'Following the picture monitor':'Analyze the tapes to follow playback.';
        el('lines').replaceChildren();
        manual=false;
        painted=false;
        rendered=null;
        pos=-1;
        paint();
        onTracksChanged?.(changed);
    }
    function scan(k,choice,skip=0,linked=false) {
        const job=jobs[k];
        if (!job) return;
        job.worker?.terminate();
        job.worker=null;
        job.tracks=null;
        job.warnings=null;
        delivery();
        job.linked=linked && (!job.source.original || job.source.shift!=null);
        el('deck-'+k).removeAttribute('data-issues');
        el('page-'+k).hidden=true;
        el('layout-'+k).hidden=true;
        el('cue-'+k).textContent='';
        error(k,'');
        service(k).replaceChildren();
        service(k).hidden=true;
        rebuild(k);
        if (!choice) { write(k,'Choose the video program on tape '+k.toUpperCase()+'.');return; }
        const {file,head,size,shift}=job.source;
        const option=choice.program+':'+choice.pid;
        program(k).value=option;
        write(k,'Reading text…');
        let worker,offset=0,grant;
        const current=()=>jobs[k]===job && job.worker===worker;
        function done(msg) {
            worker?.terminate();
            job.worker=null;
            job.tracks=[];
            write(k,msg);
            rebuild(k);
        }
        try {
            worker=job.worker=new Worker(new URL('./text-worker.js?v=studio074',import.meta.url),{type:'module'});
            worker.onerror=()=>{if(current())done('Text reader unavailable. Reload this recording.');};
            worker.onmessage=async({data})=>{
                if (!current()) return;
                if (data.next) {
                    try {
                        const part=await native.postMessage({op:'transportChunk',side:k,offset,...(grant?{grant}:{})});
                        if (!current()) return;
                        if (!part || part.program!==choice.program || part.pid!==choice.pid ||
                            part.size!==size || (offset && part.grant!==grant) ||
                            (!offset && (part.leadingBytes??0)!==head)) throw Error();
                        grant=part.grant;
                        const bytes=Uint8Array.from(atob(part.data),c=>c.charCodeAt(0));
                        offset+=bytes.length;
                        worker.postMessage(bytes.buffer,[bytes.buffer]);
                    } catch { if(current())done('Reload this recording to read the original packets.'); }
                    return;
                }
                if (data.progress!=null) {write(k,'Reading text · '+data.progress+'%');return;}
                if (data.error) return done(data.error);
                worker.terminate();
                job.worker=null;
                const {tracks,warnings}=data.result;
                job.end=data.result.end;
                job.tracks=tracks;
                job.warnings=warnings;
                delivery();
                el('deck-'+k).toggleAttribute('data-issues',!!warnings.length || tracks.some(t=>t.issues.length));
                if (tracks.length) {
                    for (const t of tracks) service(k).add(new Option(t.kind==='teletext'?
                        'Page '+t.page+' · '+t.language+' · PID '+t.pid:t.label,t.id));
                    service(k).hidden=false;
                    const preferred=tracks.find(t=>job.demo && (job.preferCC?t.id==='CC1':t.page===888))||tracks.find(t=>t.cues.length);
                    if (preferred) service(k).value=preferred.id;
                    if (job.demo) root.open=true;
                } else {
                    write(k,'No readable captions or teletext found.');
                    error(k,warnings.join(' · '));
                }
                rebuild(k);
            };
            worker.postMessage({file,head,size,track:{...choice,skip,shift}});
        } catch {done('Could not start the local text reader.');}
    }
    function load(k,source,{follow=false,demo=false,initialTicks,preferCC=false}={}) {
        const i=sides.indexOf(k);
        const start=source && Number.isSafeInteger(initialTicks)?initialTicks:null;
        if (initial[i]!=null || start!=null) times[i]=start;
        initial[i]=start;
        jobs[k]?.worker?.terminate();
        delete jobs[k];
        el('deck-'+k).hidden=!source;
        if (!source) {
            program(k).onchange=null;
            program(k).replaceChildren();
            service(k).replaceChildren();
            el('cue-'+k).textContent='';
            write(k,'');
            error(k,'');
            const canvas=el('page-'+k);
            canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
            el('layout-'+k).open=false;
        }
        if (!source) {
            delivery();
            el('delivery').open=false;
            return rebuild(k);
        }
        const {choices}=source;
        jobs[k]={source,demo,preferCC};
        const picker=program(k);
        picker.replaceChildren();
        if (choices.length!==1) picker.add(new Option(choices.length?'Choose program…':'No program found',''));
        for (const c of choices) picker.add(new Option('P'+c.program+(c.pid?' · Video '+c.pid:''),c.program+':'+c.pid));
        picker.disabled=choices.length<2;
        picker.onchange=()=>follow?selectProgram(k,picker.value):select(k,picker.value,0,false);
        service(k).onchange=()=>rebuild(k);
        el('layout-'+k).ontoggle=()=>{
            if (el('layout-'+k).open && track(k)) draw(el('page-'+k),track(k),jobs[k].shown,false);
        };
        scan(k,!follow && choices.length===1?choices[0]:null,0,source.original);
        if (!choices.length)write(k,'No usable program map.');
    }
    function select(k,value,skip=0,linked=true) {
        const job=jobs[k];
        if (!job) return;
        program(k).value=value;
        scan(k,job.source.choices.find(c=>c.program+':'+c.pid===value),skip,linked);
    }
    function trackClock(a,b) {
        linkedPicture=a!=null || b!=null;
        if (linkedPicture) initial.fill(null);
        times[0]=pictureTicks(a)??initial[0];
        times[1]=pictureTicks(b)??initial[1];
        manual=false;
        if (rows.length) {
            const label=linkedPicture?'Following the picture monitor':'Text review only';
            if (el('link').textContent!==label) el('link').textContent=label;
            paint();
        }
    }
    function counts(k) {
        const t=track(k);
        return t ? {teletext:t.kind==='teletext',changes:t.cues.length} : null;
    }
    return {load,select,track:trackClock,reviewOverlay,counts};
}
