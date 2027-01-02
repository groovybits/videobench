import {readTransportPCM} from './engine/transport-pcm.js';
import {fragmentPrefix} from './review-fragment-prefix.js';

function icon(button,path){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const line=document.createElementNS(svg.namespaceURI,'path');
    line.setAttribute('d',path);
    svg.append(line);
    button.append(svg);
}

// Displays are derived from the two unmodified preview images, never the wipe.
const make = (type, text, cls) => {
    const n = document.createElement(type);
    if (text) n.textContent = text;
    if (cls) n.className = cls;
    return n;
};
const pad = n => String(n).padStart(2, '0');
export function counter(sample) {
    if (!sample) return '--:--.---';
    const ms = Math.round(sample.timeUs / 1000);
    return pad(Math.floor(ms/60000))+':'+pad(Math.floor(ms/1000)%60)+'.'+String(ms%1000).padStart(3,'0');
}
const w=420, h=200;
function scale(ctx) {
    ctx.clearRect(0,0,w,h);
    ctx.strokeStyle='#346e525e';
    ctx.lineWidth=1;
    ctx.beginPath();
    for (let x=0; x<=w; x+=35) {ctx.moveTo(x+.5,0);ctx.lineTo(x+.5,h)}
    for (let y=0; y<=h; y+=25) {ctx.moveTo(0,y+.5);ctx.lineTo(w,y+.5)}
    ctx.stroke();
}
function plot(ctx, frames, vector) {
    scale(ctx);
    if (vector) {
        ctx.strokeStyle='#5799778c';
        ctx.beginPath();
        for (const r of [45,89]) {ctx.moveTo(w/2+r,h/2);ctx.arc(w/2,h/2,r,0,Math.PI*2)}
        ctx.stroke();
    }
    const img=ctx.getImageData(0,0,w,h);
    const color=[[109,255,180],[255,178,76]];
    // Density per grid bin, not a connected line between unrelated samples.
    for (let k=0;k<2;k++) {
        if (!frames[k]) continue;
        const a=frames[k].image, pixels=a.data;
        const bins=new Uint16Array(w*h);
        for (let j=0;j<pixels.length;j+=4) {
            const r=pixels[j],g=pixels[j+1],b=pixels[j+2];
            const l=.2126*r+.7152*g+.0722*b;
            let x,y;
            if (vector) {
                x=Math.round(w/2 + (b-l)/1.8556*.72);
                y=Math.round(h/2 - (r-l)/1.5748*.72);
            } else {
                x=Math.floor((j/4%a.width)*(w-1)/Math.max(a.width-1,1));
                y=Math.round(8+(255-l)*(h-16)/255);
            }
            bins[y*w+x]++;
        }
        const p=img.data;
        for(let j=0;j<bins.length;j++) {
            if(!bins[j]) continue;
            const f=Math.min(1,.35+.13*Math.log2(bins[j]));
            for(let c=0;c<3;c++)p[j*4+c]+=color[k][c]*f;
            p[j*4+3]=255;
        }
    }
    ctx.putImageData(img,0,0);
    ctx.fillStyle='#c0fbd0';ctx.font='14px monospace';
    if (vector) {
        for (const [v,x,y] of [['+Cr',219,15],['−Cr',219,193],['−Cb',75,96],['+Cb',313,96]]) ctx.fillText(v,x,y);
    } else {ctx.fillText('255',4,16);ctx.fillText('0',4,194)}
}
export function deltaImage(a,b) {
    const image=new ImageData(a.width,a.height);
    for(let i=0;i<image.data.length;i+=4) {
        for(let c=0;c<3;c++) image.data[i+c]=Math.abs(a.data[i+c]-b.data[i+c])*8;
        image.data[i+3]=255;
    }
    return image;
}
// Keep the monitor and exported review on the same side of a gap.
// A single available picture always fills the view. A difference requires a pair.
export function paintPreview(ctx,left,right,mode,split,paired) {
    const view=!left?'b':!right?'a':!paired && mode==='delta'?'wipe':mode;
    if (view==='wipe') {
        const cut=Math.round(left.width*split/100);
        ctx.putImageData(right,0,0);
        if (cut) ctx.putImageData(left,0,0,0,0,cut,left.height);
    } else ctx.putImageData(view==='a'?left:view==='b'?right:deltaImage(left,right),0,0);
    return view;
}
function difference(ctx,frames) {
    const d=deltaImage(frames[0].image,frames[1].image);
    const tmp=document.createElement('canvas');tmp.width=d.width;tmp.height=d.height;
    tmp.getContext('2d').putImageData(d,0,0);
    const fac=Math.min(w/d.width,h/d.height),dw=d.width*fac,dh=d.height*fac;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(tmp,(w-dw)/2,(h-dh)/2,dw,dh);
}
function deckRows(sample, deck, position) {
    const {data}=sample.image;
    let luma=0, black=0;
    for (let i=0;i<data.length;i+=4) {
        const r=data[i],g=data[i+1],b=data[i+2];
        luma+=.2126*r+.7152*g+.0722*b;
        if(r<=16&&g<=16&&b<=16)black++;
    }
    const pixels=data.length/4;
    return [
        ['DECK',deck],['SOURCE TIME',counter(sample)],['SAMPLE',String(position+1)],
        ['MEAN LUMA',(luma/pixels).toFixed(1)+' / 255'],
        ['NEAR BLACK',(100*black/pixels).toFixed(1)+'%']
    ];
}
function readout(ctx,[a,b],p,position) {
    scale(ctx);
    ctx.fillStyle='#98ffad';ctx.shadowColor='#62f798';ctx.shadowBlur=4;
    ctx.font='bold 19px monospace';
    const rows=p?[
        ['REF  A',counter(a)],['ENC  B',counter(b)],
        ['B − A',((b.timeUs-a.timeUs)/1000).toFixed(2)+' ms'],
        ['HASH DIST.',p.distance+' / 64'],
        ['RGB PSNR',p.mse?(10*Math.log10(65025/p.mse)).toFixed(2)+' dB':'∞ dB']
    ]:deckRows(a||b,a?'A':'B',position);
    for (const [i,[title,value]] of rows.entries()) {
        ctx.textAlign='left';ctx.fillText(title,17,32+i*36);
        ctx.textAlign='right';ctx.fillText(value,w-17,32+i*36);
    }
    ctx.textAlign='left';ctx.shadowBlur=0;
}
// Each slot is independently wired. Add instruments by registering a pure renderer.
const tools=[
    ['Pair data',readout,'Preview timings and quality'],
    ['Waveform',(ctx,f)=>plot(ctx,f,false),'Relative luma · 0–255'],
    ['Vectorscope',(ctx,f)=>plot(ctx,f,true),'Relative chroma · Cb / Cr'],
    ['Difference',difference,'Absolute RGB error · 8× gain'],
    ['Off',null,'Standby']
];
export function rack(parent) {
    const header=make('div',null,'rackheading');
    const ref=make('span','A  Reference','texta'), enc=make('span','B  Encode','textb');
    header.append(make('h2','Picture and audio meters'),ref,enc);
    const slots=make('div',null,'slotgrid');
    parent.setAttribute('aria-label','Preview signal monitors');
    parent.append(header,slots);
    let current=null;
    const renders=[0,1,2].map(i=>{
        const slot=make('article',null,'scopeBox'),top=make('div'),picker=make('select'),canvas=make('canvas'),caption=make('small');
        picker.setAttribute('aria-label','Instrument '+(i+1));
        for (const [key] of tools) picker.add(new Option(key,key));
        picker.selectedIndex=i;
        canvas.width=w;canvas.height=h;canvas.setAttribute('role','img');
        top.append(make('span','0'+(i+1)),picker);
        slot.append(top,canvas,caption); slots.append(slot);
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        function draw(){
            const solo=!!current&&!current.pair;
            const primary=solo?'Deck data':'Pair data';
            if(picker.options[0].text!==primary)picker.options[0].text=picker.options[0].value=primary;
            if(solo&&picker.selectedIndex===3)picker.selectedIndex=0;
            if(picker.options[3].disabled!==solo)picker.options[3].disabled=solo;
            const [,render,description]=tools[picker.selectedIndex];
            const name=picker.selectedOptions[0].text;
            const note=solo&&render===readout?'Preview luma and near-black pixels':description;
            canvas.setAttribute('aria-label',name+' · '+note);
            caption.textContent=note;
            if(!ctx)return;
            if (!current||!render) {
                ctx.clearRect(0,0,w,h);ctx.fillStyle='#578765';ctx.font='18px monospace';
                ctx.fillText(render?'NO PAIR':'STANDBY',18,36);
            } else render(ctx,current.frames,current.pair,current.position);
        }
        picker.addEventListener('change',draw);
        return draw;
    });
    const panel=parent.closest('[role=tabpanel]');
    let painted=-Infinity;
    function paint() {
        if(panel?.hidden) return;
        for(const render of renders)render();
        painted=performance.now();
    }
    panel?.addEventListener('benchactive',paint);
    return (a,b,pair,position,playing=false)=>{
        if (!current || !playing) painted=-Infinity;
        current=a||b?{frames:[a,b],pair,position}:null;
        ref.hidden=!!current&&!a;
        enc.hidden=!!current&&!b;
        if (performance.now()-painted>=65) paint();
    };
}

// One audible element at a time, limited to the chosen clip. Keep audio in
// source time. Never decode an entire user track into an unbounded PCM array.
// Animation callbacks may stop while macOS covers the window. Follow the
// real playback clock at a lower refresh rate until the monitor is visible.
const macHost = !!globalThis.webkit?.messageHandlers?.videoBenchCapture;
export function playbackFrame(draw) {
    if (!macHost) {
        const id = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(id);
    }
    let timer, frame;
    function cancel() {
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        document.removeEventListener('visibilitychange',schedule);
    }
    function fire(now) {
        cancel();
        draw(now);
    }
    function schedule() {
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        if (document.hidden) timer=setTimeout(()=>fire(performance.now()),80);
        else frame=requestAnimationFrame(fire);
    }
    document.addEventListener('visibilitychange',schedule);
    schedule();
    return cancel;
}

// A locally encoded copy can contain two nearly identical neighbors. The matcher
// rightly refuses to use a virtual tie as proof. Keep the order for review
// only when aligned RGB evidence is stronger than exchanging the neighbors.
export function likelyCopyPairs({pairs,sequences:[a,b],metadata,windowCoverage}) {
    const hints=new Map();
    if (!windowCoverage || !a.length || a.length!==b.length ||
        !metadata?.every(m=>m?.decoded===a.length && !m.overview && !m.seek && !m.scan?.active) ||
        pairs.some(p=>p.reference!==p.candidate) ||
        [a,b].some(seq=>seq.some((frame,i)=>!Number.isSafeInteger(frame.timeUs) ||
            (i>0 && frame.timeUs<=seq[i-1].timeUs))) ||
        a.some((frame,i)=>Math.abs(frame.timeUs-b[i].timeUs)>2)) return hints;
    function error(x,y) {
        const p=x.image,q=y.image;
        if (p.width!==q.width || p.height!==q.height) return Infinity;
        let sum=0;
        for (let k=0;k<p.data.length;k+=4) {
            sum+=Math.abs(p.data[k]-q.data[k])+Math.abs(p.data[k+1]-q.data[k+1])+
                Math.abs(p.data[k+2]-q.data[k+2]);
        }
        return sum/(p.width*p.height*3);
    }
    for (let k=1;k<pairs.length;k++) {
        const i=pairs[k-1].reference+1, j=i+1;
        if (pairs[k].reference!==j+1 || !windowCoverage.every(mask=>mask[i] && mask[j])) continue;
        // Require small, nonzero changes on both decks. Exact duplicates
        // and a better or equally good swapped order remain unresolved.
        const x=error(a[i],a[j]),y=error(b[i],b[j]);
        if (!(x>0 && y>0 && x<1 && y<1)) continue;
        const left=error(a[i],b[i]),right=error(a[j],b[j]);
        if (Math.max(left,right)>6 || left+right>=error(a[i],b[j])+error(a[j],b[i])) continue;
        for (const n of [i,j]) hints.set(n,{candidate:n,reason:'similar-neighbors'});
    }
    return hints;
}

// Display-only. Align the edges at accepted pairs. Within each hole, walk
// the two lists independently from the first unused sample. An equal ordinal
// is just a viewing convenience, never a match or an inferred time offset.
export function reviewSteps({pairs,sequences}) {
    const steps=[], matched=[], gaps=[], lookup=[[],[]];
    let left=0,right=0,elapsed=0;
    function append(a,b,pair) {
        const indices=[a,b], prev=steps.at(-1);
        if(prev) {
            // Keep A's cadence where possible. A B-only insertion has its
            // own duration instead of disappearing between two A pictures.
            const k=a!=null && prev.indices[0]!=null?0:1;
            const seq=sequences[k];
            elapsed+=Math.max(1,seq[indices[k]].timeUs-seq[prev.indices[k]].timeUs);
        }
        for(const [k,i] of indices.entries()) if(i!=null) lookup[k][i]=steps.length;
        steps.push({indices,pair,elapsed});
    }
    for(let i=0;i<=pairs.length;i++) {
        const endA=pairs[i]?.reference??sequences[0].length;
        const endB=pairs[i]?.candidate??sequences[1].length;
        if(left<endA || right<endB)gaps.push(steps.length);
        while(left<endA || right<endB)append(left<endA?left++:null,right<endB?right++:null,null);
        if(i<pairs.length){matched.push(steps.length);append(left++,right++,i)}
    }
    return {steps,matched,gaps,lookup};
}

// Resize the same monitor in place. Moving its video elements between
// parents can restart both decoders and break a playing comparison.
function monitorSize(monitor, row, repaint) {
    const size=make('button',null,'tv-key');
    size.type='button';
    size.id='enlarge';
    const close=make('button',null,'monitor-close');
    icon(close,'M5 9l7 7 7-7');
    close.append('Bench');
    close.type='button';
    close.title='Return to bench';
    close.setAttribute('aria-label',close.title);
    const direct=make('button',null,'monitor-full');
    direct.type='button';
    direct.id='monitor-full';
    direct.title='Full screen (F)';
    direct.setAttribute('aria-label','Full screen');
    direct.setAttribute('aria-keyshortcuts','F');
    icon(direct,'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6');
    const clean=make('button',null,'monitor-clean');
    clean.type='button';
    clean.id='monitor-clean';
    clean.title='Hide controls (H) · Tap the picture to restore';
    clean.setAttribute('aria-label','Hide controls');
    clean.setAttribute('aria-keyshortcuts','H');
    icon(clean,'M3 3l18 18M9 5.4A10 10 0 0 1 12 5c5 0 9 7 9 7l-2.4 3.2M15 18.6A10 10 0 0 1 12 19C7 19 3 12 3 12l2.4-3.2M10 10a3 3 0 0 0 4 4');
    clean.append('Hide');
    monitor.querySelector('.bar').append(clean,close);
    // Only move the controls. Reparenting the source videos can restart them.
    const tools=monitor.querySelector('#monitor-tools');
    const screen=tools.parentElement;
    tools.append(size,direct);
    const native=()=>document.fullscreenElement===monitor || document.webkitFullscreenElement===monitor;
    let suspended=[], pending=false, scroll, timer, returnKey=size;
    // Controls stay visible during pause, keyboard operation and pointer drags.
    // Follow the transport state even when playback ends without a click.
    const play=row.querySelector('#play');
    const running=()=>play.getAttribute('aria-pressed')==='true';
    function hideControls(){
        if(!monitor.dataset.view)return;
        clearTimeout(timer);
        monitor.focus({preventScroll:true});
        monitor.classList.add('quiet','clean-view');
    }
    clean.onclick=hideControls;
    function showControls(event) {
        if(event?.type==='click' && clean.contains(event.target))return;
        // A deliberate still-picture inspection lasts until the next tap or key.
        // A moving pointer on its way to the picture must not expose the wipe.
        if(event?.type?.startsWith('pointer') && monitor.classList.contains('clean-view'))return;
        if(event?.type==='keydown' && event.key.toLowerCase()==='h' &&
           monitor.classList.contains('quiet')){
            // Restoring the controls must not immediately hide them again.
            event.preventDefault();
        }
        clearTimeout(timer);
        monitor.classList.remove('quiet','clean-view');
        if(monitor.dataset.view && running())timer=setTimeout(()=>{
            if(running() && !monitor.querySelector(':focus-visible, :active'))
                monitor.classList.add('quiet');
        },2300);
    }
    new MutationObserver(showControls).observe(play,{attributes:true,attributeFilter:['aria-pressed']});
    for(const event of ['pointermove','pointerdown','pointerup','pointercancel','keydown','focusin','click'])
        monitor.addEventListener(event,showControls);
    function view(next) {
        if(next && !monitor.dataset.view) {
            scroll={left:window.scrollX,top:window.scrollY,width:window.innerWidth,height:window.innerHeight};
            // Keep keyboard navigation inside the panel, without hiding open dialogs.
            for(let node=monitor; node!==document.body; node=node.parentElement) {
                for(const sibling of node.parentElement.children) {
                    if(sibling===node || sibling.inert || sibling.matches('dialog,script,style'))continue;
                    sibling.inert=true;
                    suspended.push(sibling);
                }
            }
        }
        const refocus=next && tools.contains(document.activeElement);
        const host=next ? row : screen;
        if(tools.parentElement!==host) host.append(tools);
        if(next) monitor.dataset.view=next;
        else {
            delete monitor.dataset.view;
            for(const node of suspended)node.inert=false;
            suspended=[];
            if(scroll){
                const {left,top,width,height}=scroll;
                scroll=null;
                direct.hidden=false;
                returnKey.focus({preventScroll:true});
                window.scrollTo({left,top,behavior:'instant'});
                requestAnimationFrame(()=>{
                    if(monitor.dataset.view || !monitor.isConnected)return;
                    // After rotation the old scroll offset can leave both the
                    // picture and the transport below the visible window.
                    if(width!==window.innerWidth || height!==window.innerHeight){
                        const box=monitor.getBoundingClientRect();
                        if(box.top<0 || box.bottom>window.innerHeight)
                            monitor.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
                    }
                    repaint();
                });
            }
        }
        showControls();
        direct.hidden=!!next;
        close.hidden=clean.hidden=!next;
        const [label,title]=!next ? ['Expand','Expand picture monitor'] :
            next==='wide' ? ['Full','Enter full screen'] : ['Back','Restore bench layout'];
        size.replaceChildren();
        icon(size,!next ? 'M3 5h18v14H3z' : next==='wide' ?
            'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6' :
            'M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3');
        size.append(make('span',label));
        size.title=title;
        size.setAttribute('aria-label',title);
        // Moving the strip detaches its focused button. Keep keyboard steps in the monitor.
        if (refocus) size.focus({preventScroll:true});
    }
    async function restore() {
        if(pending)return;
        if(native()) {
            const exit=document.exitFullscreen || document.webkitExitFullscreen;
            try { await exit.call(document); }
            catch { if(native())return; }
        }
        view(null);
    }
    async function toggleFull() {
        if(pending)return;
        if(monitor.dataset.view==='full')return restore();
        if(!monitor.dataset.view) returnKey=direct;
        // Keep the wipe, transport and sound controls on phones where
        // the system video player can only show one source at a time.
        const request=monitor.requestFullscreen || monitor.webkitRequestFullscreen;
        if(request && (document.fullscreenEnabled || document.webkitFullscreenEnabled)){
            pending=true;
            try { await request.call(monitor); }
            catch { /* Use the whole available window when the host declines. */ }
            finally { pending=false; }
        }
        view('full');
        if (!monitor.contains(document.activeElement) || document.activeElement===direct)
            monitor.focus({preventScroll:true});
    }
    direct.onclick=toggleFull;
    size.onclick=()=>{
        if(pending)return;
        if(monitor.dataset.view)return toggleFull();
        returnKey=size;
        view('wide');
    };
    close.onclick=restore;
    const pictureKeys={'1':'a','2':'b',w:'wipe',d:'delta'};
    // Shortcuts belong to this monitor only. Never take keystrokes from
    // the report composer, a dialog, a slider, or another form control.
    monitor.addEventListener('keydown',event=>{
        if(event.defaultPrevented || event.repeat || event.isComposing || event.altKey ||
           event.ctrlKey || event.metaKey || event.shiftKey || document.querySelector('dialog[open]'))return;
        if(event.target!==monitor && (!event.target.matches('button') || event.target.closest('.controller,#options-open,#clear')))return;
        const key=event.key.toLowerCase();
        if(key==='h' && monitor.dataset.view){
            event.preventDefault();
            hideControls();
        } else if(key==='f') {
            event.preventDefault();
            toggleFull();
        } else if(Object.hasOwn(pictureKeys,key)){
            event.preventDefault();
            row.querySelector('#mode-'+pictureKeys[key]).click();
        } else if((key==='k' || (key===' ' && event.target===monitor)) && !play.disabled){
            event.preventDefault();
            play.click();
        }
    });
    play.setAttribute('aria-keyshortcuts','K');
    // Keep the active picture bus independent of the selected audio bus.
    for(const [key,mode] of Object.entries(pictureKeys)){
        const button=row.querySelector('#mode-'+mode);
        button.setAttribute('aria-keyshortcuts',key.toUpperCase());
        button.title+=' ('+key.toUpperCase()+')';
    }
    function fullscreenChanged() {
        if(native())view('full');
        else if(monitor.dataset.view==='full')view(null);
    }
    for(const event of ['fullscreenchange','webkitfullscreenchange'])
        document.addEventListener(event,fullscreenChanged);
    document.addEventListener('keydown',event=>{
        if(event.key==='Escape' && monitor.dataset.view && !event.defaultPrevented && !document.querySelector('dialog[open]')){
            event.preventDefault();
            restore();
        }
    });
    view(null);
}

// The tape displays are preview instruments. Never route the speaker through a
// meter, request an input device or feed the readings into the alignment map.
export function deckSignals() {
    const cells=['a','b'].map(side=>['peak','luma'].map(name=>document.getElementById(name+'-'+side)));
    function light(cell,amount,unit,number,display) {
        if(!cell)return;
        const text=amount==null?'—':display;
        if(cell.nextElementSibling.textContent===text)return;
        cell.nextElementSibling.textContent=text;
        if(amount==null)cell.removeAttribute('aria-valuenow');
        else cell.setAttribute('aria-valuenow',number);
        cell.setAttribute('aria-valuetext',amount==null?'Unavailable':text+' '+unit);
        cell.firstElementChild.style.clipPath='inset(0 '+(100-100*(amount??0))+'% 0 0)';
    }
    function paint(i,peak,image) {
        const [pk,y]=cells[i];
        if(peak==null||!Number.isFinite(peak))light(pk,null);
        else {
            const db=Math.max(-60,Math.min(0,Math.round(20*Math.log10(peak))));
            light(pk,1+db/60,'dBFS',db,db===-60?'≤-60':String(db));
        }
        const rgb=image?.data;
        if(!rgb?.length)return light(y,null);
        // Sample a bounded grid even when the preview size changes.
        const step=Math.max(1,Math.floor(rgb.length/4096))*4;
        let sum=0,n=0;
        for(let j=0;j<rgb.length;j+=step){
            sum+=.2126*rgb[j]+.7152*rgb[j+1]+.0722*rgb[j+2];
            n++;
        }
        const percent=Math.round(100*sum/(n*255));
        light(y,percent/100,'percent',percent,percent+'%');
    }
    function preview(i,frame,track,time=frame?.timeUs/1e6,livePeak=null) {
        let peak=null;
        if(Number.isFinite(time) && track?.binFrames>0){
            const sample=Math.floor((time-track.start)*track.sampleRate);
            const k=Math.floor(sample/track.binFrames);
            if(sample>=0 && sample<track.frames)for(const ch of track.channels){
                peak=Math.max(peak??0,Math.abs(ch.min[k]),Math.abs(ch.max[k]));
            }
        }
        paint(i,peak??livePeak,frame?.image);
    }
    // Direct playback precedes analysis. Sample the local video element and,
    // where supported, observe its audio stream on a disconnected output.
    function source(clips,signal) {
        let context;
        const taps=new Map();
        const canvas=document.createElement('canvas');
        canvas.width=32;canvas.height=18;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        function listen(){
            for(const {video} of clips){
                const capture=video.captureStream??video.mozCaptureStream;
                if(!capture || !globalThis.AudioContext || taps.has(video))continue;
                const tap={};
                taps.set(video,tap);
                try {
                    tap.stream=capture.call(video);
                    // Some engines expose the second track only after playback starts.
                    const attach=track=>{
                        if(track.kind!=='audio'){track.stop();return;}
                        if(signal.aborted || tap.input)return;
                        context??=new AudioContext();
                        tap.input=context.createMediaStreamSource(new MediaStream([track]));
                        const split=context.createChannelSplitter(2);
                        tap.input.connect(split);
                        tap.planes=[0,1].map(i=>{
                            const node=context.createAnalyser();
                            node.fftSize=2048;
                            split.connect(node,i);
                            return {node,pcm:new Float32Array(node.fftSize)};
                        });
                        context.resume().catch(()=>{});
                    };
                    tap.stream.onaddtrack=event=>{try{attach(event.track);}catch{}};
                    for(const track of tap.stream.getTracks())attach(track);
                } catch { /* Raw PCM is optional. Playback stays native. */ }
            }
            context?.resume().catch(()=>{});
        }
        signal.addEventListener('abort',()=>{
            for(const tap of taps.values()){
                tap.input?.disconnect();
                if(tap.stream)tap.stream.onaddtrack=null;
                for(const track of tap.stream?.getTracks()??[])track.stop();
            }
            context?.close().catch(()=>{});
            taps.clear();
        },{once:true});
        function read({video,side}){
            let image=null;
            if(ctx && video.readyState>=2)try {
                ctx.drawImage(video,0,0,32,18);
                image=ctx.getImageData(0,0,32,18);
            }catch{ /* A protected surface has no picture reading. */ }
            paint(side==='b'?1:0,peakOf(video),image);
        }
        function peakOf(video){
            let peak=null;
            const tap=taps.get(video);
            if(context?.state==='running' && tap?.planes && !video.ended && !video.paused){
                peak=0;
                for(const {node,pcm} of tap.planes) {
                    node.getFloatTimeDomainData(pcm);
                    for(const x of pcm)peak=Math.max(peak,Math.abs(x));
                }
            }
            return peak;
        }
        return {read,listen,peakOf};
    }
    return {preview,source};
}

export function transport({getResult,files,seek,wipe,selectDeck,transportProgram,previewAudio,monitorTrack,monitorHelp,getReview=()=>null,playbackChanged=()=>{},levels=deckSignals()}) {
    const el=id=>document.getElementById(id);
    const bank=make('div',null,'keybank');
    const video=make('div',null,'vb-group'), speaker=make('div',null,'vb-group soundkeys');
    // Keep one set of controls and the same tab order at all monitor sizes.
    const playback=make('div',null,'keyset playback-keys');
    const picture=make('div',null,'keyset picture-keys');
    for(const [group,name] of [[playback,'Playback'],[picture,'Video'],[speaker,'Audio']]){
        group.setAttribute('role','group');
        group.setAttribute('aria-label',name);
    }
    video.append(playback,picture);
    const mix=el('mix-speakers');
    const volume=make('input');
    volume.type='range';volume.id='speaker-level';volume.min='0';volume.max='100';volume.value='65';
    volume.setAttribute('aria-label','Speaker volume');
    let selection='off';
    const enabled=side=>selection==='both'||selection===side;
    const level=()=>Number(volume.value)/100/(selection==='both'?2:1);
    // The demo tones peak near 0.66. Keep listening levels at the original
    // gentle 0.055 ceiling without scaling the samples sent to the graphs.
    const demoGain=()=>level()/12;
    const percent=make('output',volume.value+'%','speaker-percent');
    const deviceVolume=make('small','Use device volume','device-volume');
    deviceVolume.hidden=true;
    function showVolumeControl(adjustable){
        volume.hidden=percent.hidden=!adjustable;
        deviceVolume.hidden=adjustable;
    }
    // A device may accept the write synchronously, then revert to system
    // volume. Recheck only the most recent request on the same source.
    let levelCheck=null;
    function routeSource(){
        const target=source, requested=level();
        clearTimeout(levelCheck);
        const adjustable=target.listen(selection,requested)!==false;
        if(!adjustable)showVolumeControl(false);
        else if(target.hasLevel)levelCheck=setTimeout(()=>{
            if(source===target && requested===level() && !target.hasLevel(requested))showVolumeControl(false);
        },220);
    }
    function setMediaLevel(element){
        try { element.volume=level(); } catch { showVolumeControl(false);return; }
        const requested=level();
        if(Math.abs(element.volume-requested)>.001)showVolumeControl(false);
        else setTimeout(()=>{
            if(channels.some(c=>c.audio===element) && requested===level() &&
                Math.abs(element.volume-requested)>.001)showVolumeControl(false);
        },220);
    }
    percent.setAttribute('for',volume.id);
    volume.oninput=()=>{
        percent.textContent=volume.value+'%';
        if(source)routeSource();
        for(const channel of channels)channel.setLevel();
    };
    const hint=make('small','Sound off','speaker-note');
    hint.id='speaker-note';hint.setAttribute('role','status');
    const modeTag=document.querySelector('.screen-mode');
    const buttons=[];
    function key(row,id,title,text,fn,pressed){
        const b=make('button',text,'tv-key');
        b.type='button';b.id=id;b.title=title;b.setAttribute('aria-label',title);
        if (pressed!==undefined) b.setAttribute('aria-pressed',String(pressed));
        b.addEventListener('click',fn);buttons.push(b);row.append(b);return b;
    }
    let current=0, playing=false, loop=false, mode='wipe', timer=null, last=0, elapsed=0, rate=1;
    const lights=(group,active)=>{for(const [id,b] of Object.entries(group))b.setAttribute('aria-pressed',String(id===active))};
    // A solo timeline indexes one deck directly. Never invent a pair for playback.
    let solo=null, source=null;
    const count=()=>solo===null?(getReview()?.steps.length ?? getResult()?.pairs.length ?? 0):getResult().sequences[solo].length;
    // WebKit can still have range requests in flight after pause or mute.
    // Keep at most one URL per deck for the current result. Eject, clear,
    // replacing a file or changing an in-point all reset the result.
    const audioURLs = new Map();
    // Only the Catalyst shell installs the packet decoder bridge.
    const catalyst=typeof globalThis.webkit?.messageHandlers?.videoBenchAAC?.postMessage==='function';
    function changeMonitor(side) {
        // Cancel any outstanding demux before releasing the previous track.
        // Muted and paused decks stay that way until explicitly played.
        const channel=channels.find(c=>c.side===side);
        if(!channel)return;
        channel.silence();
        const old=audioURLs.get(side);
        if (old) URL.revokeObjectURL(old.url);
        audioURLs.delete(side);
        announce();
        if (enabled(side) && !source) channel.startAudio();
    }
    function releaseAudioURLs() {
        for (const {url} of audioURLs.values()) URL.revokeObjectURL(url);
        audioURLs.clear();
    }
    // Each deck owns its decoder, pending track request, cue and meter. Sharing
    // any of these would let muting one deck also cancel or retime the other.
    function createChannel(sound){
        let audio=null, token=0, previous=-1, ctx, toneSource, gain, changes=0;
        let speakerTap=null, pendingAudio=null, notice='';
        let openPCM=null, pcmTimer, pcmBuffer=null;
        function notify(message){notice=message;announce()}
        const idx=(position=current)=>{
            if(solo!==null)return position;
            const review=getReview();
            if(review){
                const side=sound==='a'?0:1;
                return review.steps[position].indices[side];
            }
            const pair=getResult().pairs[position];
            return sound==='a'?pair.reference:pair.candidate;
        };
        const clip=()=>getResult()?.sequences[sound==='a'?0:1];
        let correctedAt=-Infinity, audioStamp=null, cueOffset=0, previousPosition=0;
        let reviewOffset=null, audioEnd=Infinity, openingUntil=0, transportProgressAt=null;
        const mapOffset=(position=current)=>idx(position)==null?null:clip()[idx(position)].timeUs-clock(position);
        // Show gaps is a continuous listen. Anchor only on Play, speaker change
        // or loop. A manual cue inside a one-sided gap advances from this deck's
        // last picture, or from its selected in-point if there was no picture yet.
        function anchorAudio() {
            previousPosition=current;
            previous=idx()??-1;
            reviewOffset=null;
            audioEnd=Infinity;
            if(solo!==null || !getReview())return;
            const r=getResult(), start=r.starts?.[sound]??clip()[0].timeUs;
            const duration=r.metadata?.[sound==='a'?0:1]?.analysisDuration;
            if(Number.isFinite(duration))audioEnd=start/1e6+duration;
            while(previousPosition>=0 && idx(previousPosition)==null)previousPosition--;
            previous=previousPosition<0?-1:idx(previousPosition);
            reviewOffset=previousPosition<0?start:mapOffset(previousPosition);
        }
        const sourceTime=()=>((reviewOffset===null?clip()[idx()].timeUs:reviewOffset+clock(current))+elapsed)/1e6;
        // A one-pair lag can trigger two decoder flushes within 125 ms. Keep B
        // continuous only if both neighbours confirm the current audio offset.
        // The picture map and the timing-jump indicator still show both changes.
        function briefLag(offset) {
            if (solo!==null || sound!=='b' || rate<1 || !current || current+1>=count()) return false;
            const lag=cueOffset-offset;
            return lag>105000 && lag<=125000 && clock(current+1)-clock(current)<=125000 &&
                mapOffset(current-1)===cueOffset && mapOffset(current+1)===cueOffset;
        }
        function cueAudio(target) {
            correctedAt=performance.now();
            cueOffset=mapOffset();
            audio.currentTime=target;
            audioStamp=Math.round(target*1e6);
        }
        function releaseAudio() {
            if(!audio)return;
            const old=audio;
            audio=null;
            old.onloadedmetadata=old.onerror=null;
            old.pause();old.removeAttribute('src');old.load();
        }
        function silence() {
            notice='';
            changes=0;
            openingUntil=0;
            transportProgressAt=null;
            pendingAudio?.abort();
            pendingAudio=null;
            openPCM=null;
            clearTimeout(pcmTimer);
            pcmTimer=undefined;
            pcmBuffer=null;
            speakerTap?.controller.abort();
            speakerTap=null;
            token++;
            previous=-1;
            releaseAudio();
            fadeTone();
            if(ctx){
                const closing=ctx;
                ctx=null;
                setTimeout(()=>closing.close().catch(()=>{}),30);
            }
            correctedAt=-Infinity;audioStamp=null;
        }
        // A direct stop/start can splice a tone at an arbitrary sample.
        // Crossfade on the audio clock, independently of animation frames.
        function fadeTone() {
            if (!toneSource) return;
            const old=toneSource, envelope=gain, now=ctx.currentTime;
            envelope.gain.cancelScheduledValues(now);
            envelope.gain.setTargetAtTime(0,now,.002);
            old.onended=()=>{old.disconnect();envelope.disconnect()};
            old.stop(now+.016);
            toneSource=null;
        }
        function cueTone(buffer) {
            fadeTone();
            const target=sourceTime();
            const end=Math.min(audioEnd,buffer.duration);
            if(pcmBuffer && !(target>=0 && target<end))return;
            gain=ctx.createGain();
            gain.gain.setValueAtTime(0,ctx.currentTime);
            gain.gain.setTargetAtTime(pcmBuffer?level():demoGain(),ctx.currentTime,.002);
            gain.connect(ctx.destination);
            const node=ctx.createBufferSource();
            node.buffer=buffer;
            node.playbackRate.value=rate;
            node.connect(gain);
            if(pcmBuffer){
                node.start(0,target,end-target);
                cueOffset=mapOffset();
            } else node.start(0,target);
            toneSource=node;
        }
        function resumeAudio() {
            const active=audio, stamp=token;
            active.play().catch(()=>{
                if (stamp!==token || active!==audio || !playing) return;
                silence();
                notify('Sound paused · mute and unmute to retry');
            });
        }
        async function startAudio() {
            silence();announce();
            if(!enabled(sound)||!playing)return;
            anchorAudio();
            if(sourceTime()>=audioEnd)return;
            const stamp=token;
            const program=transportProgram?.(sound);
            const choice=monitorTrack?.(sound);
            const info=getResult().metadata?.[sound==='a'?0:1];
            const selected=files[sound];
            const ts=!!(info?.ts || program);
            const pcm=ts && choice && choice.codec!=='AAC';
            const currentTrack=()=>stamp===token && playing && enabled(sound) && files[sound]===selected &&
                (!ts || (transportProgram?.(sound)===program && monitorTrack?.(sound)===choice));
            function failed(error) {
                if(!currentTrack())return;
                silence();
                notify(ts ? 'Picture only. '+(error?.message || 'The selected audio track could not play.') :
                    'Sound unavailable · try another source or codec');
            }
            try {
                if(getResult().tones){
                    const {samples,sampleRate}=getResult().tones[sound==='a'?0:1];
                    ctx=new AudioContext();
                    const buffer=ctx.createBuffer(1,samples.length,sampleRate);
                    buffer.copyToChannel(samples,0);
                    cueTone(buffer);
                    ctx.resume().catch(failed);
                    return;
                }
                const preview=previewAudio?.(sound,info);
                if (ts) {
                    const reason=monitorHelp?.(sound);
                    if (reason) return notify(reason);
                    if (!program || !info || !choice) return failed(Error('Could not verify the selected program and audio PID.'));
                }
                if (preview===null) return notify('This source has no audio track.');
                let pcmReady;
                if (catalyst && pcm && globalThis.AudioContext) {
                    // Activate in Play/Listen, before awaiting the demuxer.
                    try {
                        ctx=new AudioContext();
                        pcmReady=ctx.resume().then(()=>true,()=>false);
                    } catch { /* Allow the ordinary media element to open. */ }
                }
                const a=audio=new Audio();
                // Hold the cue while this decoder opens. A stalled speaker must
                // not prevent picture playback indefinitely.
                openingUntil=performance.now()+2000;
                a.disableRemotePlayback=true;
                setMediaLevel(a);a.preload='auto';a.playbackRate=rate;
                if (!audioURLs.has(sound)) {
                    let input=preview??files[sound],sourceChannels;
                    if (ts) {
                        // Use the selected PID from the original service, even
                        // when the picture decoder uses an isolated video copy.
                        notify('Opening '+choice.codec+' · Program '+program.program+' · PID '+choice.pid);
                        const controller=pendingAudio=new AbortController();
                        if (pcm) {
                            if (!info.ts) return failed(Error('The MPEG-2 picture clock is unavailable.'));
                            const decoded=await readTransportPCM(program,choice,info,clip()[0].timeUs,controller.signal);
                            input=decoded.wave;
                            sourceChannels=decoded.sourceChannels;
                        } else {
                            const {transportAudioPreview}=await import('./quick-encode.js?v=studio1815');
                            controller.signal.throwIfAborted();
                            input=await transportAudioPreview(program,info,controller.signal,choice);
                        }
                        if (!currentTrack()) return;
                        pendingAudio=null;
                        if (input===program.file) return failed(Error('Could not verify the selected AAC track and timing.'));
                    }
                    audioURLs.set(sound,{url:URL.createObjectURL(input),sourceChannels,
                        wave:catalyst && pcm?input:null});
                }
                const {url,sourceChannels,wave}=audioURLs.get(sound);
                const format=sourceChannels===6 ? 'AC-3 5.1 → stereo (LFE omitted)' : choice?.codec;
                const trackNote=()=> 'Source '+sound.toUpperCase()+' · Program '+program.program+' · '+format+
                    ' · '+(choice.language?choice.language+' · ':'')+'PID '+choice.pid;
                if(pcmReady && wave)openPCM=async()=>{
                    openPCM=null;
                    clearTimeout(pcmTimer);
                    const context=ctx;
                    try {
                        transportProgressAt=null;
                        releaseAudio();
                        pcmTimer=setTimeout(()=>failed(Error('PCM playback timed out.')),2000);
                        if(!await pcmReady)throw Error('PCM playback could not start.');
                        if(!currentTrack())return;
                        const bytes=await wave.arrayBuffer();
                        if(!currentTrack())return;
                        // The monitor produces PCM16 WAV on the picture origin.
                        // Check that Web Audio preserved its duration and layout.
                        const header=new DataView(bytes);
                        const channels=header.getUint16(22,true), hz=header.getUint32(24,true);
                        const frames=header.getUint32(40,true)/(2*channels);
                        const buffer=await context.decodeAudioData(bytes);
                        if(!currentTrack())return;
                        if(context.state!=='running' || buffer.numberOfChannels!==channels ||
                           !(Math.abs(buffer.duration-frames/hz)<=1/buffer.sampleRate+1/hz))
                            throw Error('Could not verify the PCM playback clock.');
                        const target=sourceTime();
                        if(!(target>=0 && target<Math.min(buffer.duration,audioEnd)))
                            throw Error('The selected audio PID has ended at this picture cue.');
                        pcmBuffer=buffer;
                        cueTone(buffer);
                        clearTimeout(pcmTimer);
                        pcmTimer=undefined;
                        notify(trackNote()+' · PCM');
                    } catch(error) { failed(error) }
                };
                a.onerror=()=>{if(!openPCM && audio===a)failed(a.error)};
                a.onloadedmetadata=()=>{
                    if (!currentTrack() || audio!==a) return;
                    openPCM=null;
                    clearTimeout(pcmTimer);
                    pcmTimer=undefined;
                    ctx?.close().catch(()=>{});
                    ctx=null;
                    const target=sourceTime();
                    if (ts && target>=a.duration) return failed(Error('The selected audio PID has ended at this picture cue.'));
                    if (program) notify(trackNote());
                    if (!getResult()?.audioTracks?.[sound==='a'?0:1] && (a.captureStream || a.mozCaptureStream)) {
                        const controller=new AbortController();
                        speakerTap={controller,meter:levels.source([{video:a}],controller.signal)};
                        speakerTap.meter.listen();
                    }
                    if (target>=audioEnd) {a.pause();return}
                    if (ts || Math.abs(a.currentTime-target)>.015) cueAudio(target);
                    else {
                        cueOffset=mapOffset();
                        audioStamp=Math.round(a.currentTime*1e6);
                        correctedAt=performance.now();
                    }
                    if(a.playbackRate!==rate)a.playbackRate=rate;
                    // Start transport sound only after applying the current
                    // picture cue, including when the operator switches AAC PIDs.
                    if(ts)a.play().catch(failed);
                };
                if(ts){
                    openingUntil=0;
                    transportProgressAt=performance.now();
                    if(openPCM)pcmTimer=setTimeout(()=>{
                        if(currentTrack() && a.readyState===0)openPCM?.();
                    },2000);
                }
                a.src=url;
                // WebKit can defer blob metadata until explicitly asked to load.
                // Keep playback gated on the seek in the metadata handler.
                if(ts)a.load();
                else a.play().catch(failed);
            } catch(error) { failed(error) }
        }
        function followAudio() {
            if(!playing||!enabled(sound))return;
            const n=idx();
            // A picture on the opposite deck is not a sound anchor. Keep the
            // audio decoder running until the next real clock on this deck.
            if(n==null)return;
            const shift=previous<0?0:Math.abs((clip()[n].timeUs-clip()[previous].timeUs)-(clock(current)-clock(previousPosition)));
            const jumped=previous>=0 && (n-previous!==current-previousPosition || shift>15000);
            previous=n;
            previousPosition=current;
            if(jumped){changes++;announce()}
            // The review map includes every picture. Rejoining a pair may put its
            // PTS behind the speaker. Do not replay or skip sound to chase it.
            if(reviewOffset!==null)return;
            if(pcmBuffer){
                const offset=mapOffset();
                if(Math.abs(offset-cueOffset)>105000 && !briefLag(offset))cueTone(pcmBuffer);
                return;
            }
            if(toneSource && shift>15000)cueTone(toneSource.buffer);
            // Keep reporting every map jump, but don't flush the audio decoder
            // for cadence jitter or while a previous correction is still settling.
            if(!audio || audio.readyState<1 || audio.seeking || (transportProgressAt!==null && audio.ended))return;
            const offset=mapOffset();
            if(Math.abs(offset-cueOffset)<=105000 || briefLag(offset))return;
            const target=sourceTime(), now=performance.now();
            if (Math.abs(audio.currentTime-target)>.105 && (shift>105000 || now-correctedAt>=350)) {
                cueAudio(target);
                if(audio.paused&&playing)resumeAudio();
            }
        }
        function advanceUs(){
            let advance=null;
            if(pcmBuffer && ctx.state!=='running'){
                silence();
                notify('Picture only. PCM playback stopped.');
            }
            // With native sound, follow decoded media time. During buffering the
            // picture holds instead of forcing the speaker to skip ahead. The
            // media clock already reflects the playback rate. Re-anchor after a
            // seek, and let the picture finish if the track ends early.
            if(audio && openingUntil) {
                if(!audio.error && !audio.ended && (audio.readyState<2 || audio.seeking) &&
                   performance.now()<openingUntil) {
                    return 'opening';
                }
                openingUntil=0;
            }
            const transportAudio=transportProgressAt!==null;
            if(audio && !audio.paused && !audio.ended && !audio.seeking && audio.readyState>=1) {
                const stamp=Math.round(audio.currentTime*1e6);
                if(audioStamp!==null && stamp>=audioStamp)advance=stamp-audioStamp;
                // A solo audio seek may land just before the requested cue.
                // Re-anchor without charging decoder startup time to the picture.
                else if(solo!==null && audioStamp!==null)advance=0;
                audioStamp=stamp;
                if(audio.currentTime>=audioEnd)audio.pause();
            } else if(!transportAudio)audioStamp=null;
            if(transportAudio){
                if(audio.ended || (audio.paused && audio.currentTime>=audioEnd))return advance||null;
                const now=performance.now();
                // A resolved play() can still leave the media clock stationary.
                // Allow buffering, then release the speaker before using wall time.
                if(advance>0)transportProgressAt=now;
                else if(now-transportProgressAt<2000)return advance??'opening';
                else {
                    if(openPCM && audio.readyState===0){
                        openPCM();
                        return null;
                    }
                    silence();
                    notify('Picture only. The selected audio clock stopped advancing.');
                    return null;
                }
            }
            return advance;
        }
        function replay(){
            // Reuse the decoder or tone buffer across loops.
            anchorAudio();
            if (pcmBuffer || toneSource) cueTone(pcmBuffer??toneSource.buffer);
            else if (audio && audio.readyState>=1) {
                cueAudio(sourceTime());
                if(transportProgressAt!==null)transportProgressAt=performance.now();
                if(audio.paused)resumeAudio();
            } else if(pcmTimer===undefined)startAudio();
        }
        function setLevel(){
            if(audio)setMediaLevel(audio);
            if(toneSource)gain.gain.setTargetAtTime(pcmBuffer?level():demoGain(),ctx.currentTime,.012);
        }
        function setRate(){
            if(audio)audio.playbackRate=rate;
            if(toneSource)toneSource.playbackRate.value=rate;
        }
        return {side:sound,silence,startAudio,followAudio,advanceUs,replay,setLevel,setRate,
            get audio(){return audio},get speakerTap(){return speakerTap},
            get note(){
                const info=notice || (files[sound]?'Source '+sound.toUpperCase()+' · native audio if present':'Demo tone '+sound.toUpperCase());
                return info+(changes?' · '+changes+' timing jump'+(changes===1?'':'s'):'');
            },
            get notice(){return notice}
        };
    }
    const channels=['a','b'].map(createChannel);
    function announce(){
        if(selection==='both'){
            const notices=channels.filter(c=>c.notice).map(c=>c.side.toUpperCase()+' · '+c.note);
            hint.textContent=notices.join(' / ')||'A + B';
        }else hint.textContent=channels.find(c=>enabled(c.side))?.note||'Muted';
    }
    function clock(i){
        const r=getResult(),pos=Math.max(i,0);
        if(solo===null && getReview())return getReview().steps[pos].elapsed;
        return solo===null?r.sequences[0][r.pairs[pos].reference].timeUs:r.sequences[solo][pos].timeUs;
    }
    function labelControls(){
        const review=!!getReview();
        const deck=solo===0?'A':'B';
        const labels=source ? [
            [home,'Return to source starts'],
            [repeat,'Loop source playback'],
            [play,playing?'Pause playback':'Play sources']
        ] : [
            [home,solo===null?(review?'Return to first picture':'Return to first pair'):'Rewind deck '+deck],
            [repeat,solo===null?(review?'Loop all pictures':'Loop matched pairs'):'Loop deck '+deck],
            [play,playing?'Pause playback':solo===null?(review?'Play all pictures':'Play matched pairs'):'Play deck '+deck]
        ];
        for(const [button,title] of labels) {
            button.title=title;button.setAttribute('aria-label',title);
        }
    }
    function stop() {
        const refresh=playing&&!source;
        timer?.();timer=null;playing=false;
        for(const channel of channels)channel.silence();
        source?.pause();
        if (refresh) el('bay-scopes').dispatchEvent(new Event('benchactive'));
        play.textContent='▶';labelControls();
        play.setAttribute('aria-pressed','false');
        playbackChanged();
    }
    function step(t){
        if(!playing)return;
        const advance=Math.max(0,t-last)*1000*rate;
        last=t;
        // Read both clocks so switching speakers cannot charge stale elapsed
        // time to the picture. Only one deck drives a shared playhead.
        let mediaTime=null;
        for(const channel of channels)if(enabled(channel.side)){
            const delta=channel.advanceUs();
            if (delta!==null && (mediaTime===null || mediaTime==='opening')) mediaTime=delta;
        }
        if(mediaTime==='opening'){timer=playbackFrame(step);return}
        elapsed+=mediaTime??advance;
        const n=count();
        // Consume all due PTS intervals, drawing only the latest picture.
        // A slow refresh must not slow the media clock or change the map.
        const from=current;
        let due=current;
        while(due+1<n){
            const dt=clock(due+1)-clock(due);
            if(elapsed<dt)break;
            elapsed-=dt;
            due++;
        }
        if(due!==from){
            seek(due);
            for(const channel of channels)if(enabled(channel.side))channel.followAudio();
        }
        if(due===n-1 && elapsed>=Math.max(1,clock(due)-clock(due-1))){
            if(loop){
                seek(0);elapsed=0;
                for(const channel of channels)if(enabled(channel.side))channel.replay();
            }
            else {stop();return}
        }
        timer=playbackFrame(step);
    }
    function toggle(){
        if(playing){stop();return}
        if(source){
            playing=true;play.textContent='Ⅱ';labelControls();
            play.setAttribute('aria-pressed','true');
            source.play(rate,()=>loop);
            playbackChanged();
            return;
        }
        const n=count();if(n<2)return;
        if(current===n-1)seek(0);
        elapsed=0;last=performance.now();playing=true;
        play.textContent='Ⅱ';labelControls();
        play.setAttribute('aria-pressed','true');
        for(const channel of channels)if(enabled(channel.side))channel.startAudio();
        timer=playbackFrame(step);
        playbackChanged();
    }
    const home=key(playback,'rewind','Return to first pair',null,()=>{stop();if(source)source.seek(0);else seek(0)});
    icon(home,'M4 4v6h6 M4 10a8.3 8.3 0 1 1 1 7');
    const play=key(playback,'play','Play matched pairs','▶',toggle,false);
    const repeat=key(playback,'loop','Loop matched pairs',null,()=>{loop=!loop;repeat.setAttribute('aria-pressed',String(loop))},false);
    icon(repeat,'M2 12a6 6 0 0 1 6-6h9m-3.2-3.2L17 6l-3.2 3.2 M22 12a6 6 0 0 1-6 6H7m3.2-3.2L7 18l3.2 3.2');
    const speed=make('select',null,'tv-key');speed.id='speed';speed.setAttribute('aria-label','Playback speed');
    for (const v of [.25,.5,1,2])speed.add(new Option(v+'×',String(v)));
    speed.value='1';speed.onchange=()=>{
        rate=Number(speed.value);source?.speed(rate);
        for(const channel of channels)channel.setRate();
    };
    buttons.push(speed);playback.insertBefore(speed,repeat);playback.append(el('clear'));
    const views={};
    function setMode(name) {
        mode=name;lights(views,mode);
        modeTag.textContent=solo!==null?'DECK '+name.toUpperCase()
            :({wipe:'A/B',a:'REF   A',b:'ENC   B',delta:'DIFF   ×8'})[mode];
        playbackChanged();
    }
    function selectSolo(side) {
        if(solo===null||solo===side||!selectDeck||!getResult().sequences[side]?.length)return;
        const resume=playing;
        stop();
        selectDeck(side);
        if(resume&&solo===side)toggle();
    }
    function changeMode(name) {
        if(solo!==null)return selectSolo(name==='a'?0:1);
        setMode(name);
        if(gapVisible)modeTag.textContent='UNPAIRED';
        wipe();
    }
    for(const [id,title,text] of [['a','Reference picture','A'],['wipe','A/B · split view with draggable wipe','A/B'],['b','Encoded picture','B'],['delta','Absolute difference, eight times gain','Δ×8']])
        views[id]=key(picture,'mode-'+id,title,text,()=>{
            if(id==='wipe' && source?.openWipe) return source.openWipe();
            changeMode(id);
        },id==='wipe');
    monitorSize(document.querySelector('.review'),video,()=>{
        // Restore a paused preview from the displayed frame. Keep original
        // videos in place and never seek, reload or resume them on exit.
        if(source || playing || el('image').hidden)return;
        if(solo===null)wipe();
        else if(shown[solo]?.image)el('image').getContext('2d').putImageData(shown[solo].image,0,0);
    });
    const sources={};
    function showSpeakers(){
        for(const [id,button] of Object.entries(sources)){
            button.setAttribute('aria-pressed',String(enabled(id)));
            button.title=(enabled(id)?'Mute ':'Listen to ')+id.toUpperCase();
        }
        announce();
    }
    // Playback and deck changes can explicitly route a speaker without
    // toggling the operator's last choice, even when mixing is enabled.
    function chooseSpeaker(id){
        if(id===selection)return;
        const before=selection;
        selection=id;
        showSpeakers();
        if(source){routeSource();return}
        if(solo!==null&&id!=='off'&&id!==mode)return selectSolo(id==='a'?0:1);
        for(const channel of channels){
            if(!enabled(channel.side))channel.silence();
            else if(channel.side===before||before==='both')channel.setLevel();
        }
        for(const channel of channels)
            if(enabled(channel.side)&&channel.side!==before&&before!=='both')channel.startAudio();
    }
    function toggleSpeaker(id){
        if(selection==='both')return chooseSpeaker(id==='a'?'b':'a');
        if(selection===id)return chooseSpeaker('off');
        const canMix=mix.checked&&solo===null&&!sources.a.disabled&&!sources.b.disabled;
        chooseSpeaker(canMix&&selection!=='off'?'both':id);
    }
    const cone='M2 9h4l5-4v14l-5-4H2z ';
    for(const [id,title,text] of [['a','Listen to reference A','A'],['b','Listen to encode B','B']]){
        const button=sources[id]=key(speaker,'sound-'+id,title,text,()=>toggleSpeaker(id),false);
        icon(button,cone+'M15 9l6 6m0-6-6 6');
        icon(button,cone+'M15 8a6 6 0 0 1 0 8 M18 5a10 10 0 0 1 0 14');
    }
    mix.onchange=()=>{if(!mix.checked&&selection==='both')chooseSpeaker('off')};
    showSpeakers();
    speaker.append(volume,percent,deviceVolume,hint);buttons.push(volume);
    bank.append(video,speaker);document.querySelector('.transport').append(bank);
    for(const id of ['prev','next','timeline','jump','print'])el(id)?.addEventListener(id==='timeline'?'input':'click',stop,true);
    if (!macHost) document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
    window.addEventListener('beforeprint',stop);
    const rackDisplay=rack(el('instruments'));
    let gapVisible=false;
    let shown=[];
    // A speaker can keep running across a missing picture. Meter its own
    // clock even there. Refresh the cued position as each scan completes.
    function refreshLevels(){
        for (const [i,side] of ['a','b'].entries()) {
            const track=getResult()?.audioTracks?.[i];
            const {audio,speakerTap}=channels[i];
            const audible=audio && enabled(side) && !audio.ended && !audio.paused;
            const time=audible?audio.currentTime:undefined;
            const live=audible && !track?speakerTap?.meter.peakOf(audio):null;
            levels.preview(i,shown[i],track,time,live);
        }
    }
    function draw(left,right,pair,position,unpaired=false) {
        if(solo!==null){solo=null;stop()}
        current=position||0;
        for(const key of buttons)key.disabled=!pair&&!unpaired;
        if(pair||unpaired){
            play.disabled=count()<2;home.disabled=current===0;
            views.delta.disabled=unpaired;
            views.wipe.disabled=!(left&&right);
            views.a.disabled=!left; views.b.disabled=!right;
        }
        shown=[left,right];
        refreshLevels();
        el('counter-a').textContent=counter(left);el('counter-b').textContent=counter(right);
        if(unpaired!==gapVisible){
            gapVisible=unpaired;
            if(unpaired)modeTag.textContent='UNPAIRED';
            else setMode(mode);
        }
        if(unpaired) {
            // No PSNR, difference image or pairing statistics in a gap.
            rackDisplay(null,null,null,0,false);
        } else rackDisplay(left,right,pair,position,playing);
    }
    function drawSolo(side,sample,position) {
        const name=side===0?'a':'b';
        if(solo!==side){
            if(playing)stop();
            if(solo===null){
                const other=1-side;
                el('counter-'+(other===0?'a':'b')).textContent=counter(getResult().sequences[other][0]);
            }
            solo=side;
            setMode(name);
            labelControls();
            for(const key of buttons)key.disabled=false;
            views.wipe.disabled=views.delta.disabled=true;
            for(const [i,deck] of ['a','b'].entries()){
                views[deck].disabled=sources[deck].disabled=!getResult().sequences[i].length;
            }
            if(selection!=='off')selection=name;
            showSpeakers();
        }
        current=position;
        play.disabled=count()<2;home.disabled=current===0;
        shown=side===0?[sample,null]:[null,sample];
        refreshLevels();
        el('counter-'+name).textContent=counter(sample);
        rackDisplay(side===0?sample:null,side===1?sample:null,null,current,playing);
    }
    function activateSource(value,autoplay=true){
        source=value;
        for(const key of buttons)key.disabled=false;
        const decks=value.sides ?? ['a','b'].filter(side=>files[side]);
        for(const side of ['a','b'])views[side].disabled=sources[side].disabled=!decks.includes(side);
        views.delta.disabled=true;
        views.wipe.disabled=decks.length<2 && !value.openWipe;
        changeMode(decks.length<2 ? decks[0] : 'wipe');
        routeSource();
        if (autoplay) toggle();
    }
    function reset(keepSpeaker=false){
        clearTimeout(levelCheck);stop();source=null;labelControls();releaseAudioURLs();showVolumeControl(true);
        // A new encode can keep the selected deck, never its old decoder or audio URL.
        // Playback still waits for Play. Explicit mute survives every replacement.
        if(!keepSpeaker || selection==='both' || !files[selection])selection='off';
        showSpeakers();
        draw();changeMode('wipe');
    }
    return {draw,drawSolo,selectSolo,activateSource,reset,stop,refreshLevels,labelControls,changeMode,changeMonitor,chooseSpeaker,view:()=>mode};
}

// Browser-only, in-memory tuner. Never enumerate devices or request access
// while opening the picker. Only an explicit preview starts a stream.
const captureSources=['camera','user','environment','display'];
// Same per-file ceiling as the local encoder and VMAF workflow.
const MiB=1024*1024, maxBytes=256*MiB;

function releaseCaptureTracks(stream,original=[]) {
    // A detached track can still own the camera or microphone.
    for (const track of new Set([...original,...stream.getTracks()])) track.stop();
}

function captureError(error) {
    switch (error?.name) {
        case 'NotAllowedError':
        case 'SecurityError':
            return 'Access was declined or blocked. Check the browser’s site permissions to try again.';
        case 'NotFoundError':
        case 'OverconstrainedError':
            return 'That input is unavailable. Try the default camera or turn off sound.';
        case 'NotReadableError':
            return 'The device may be busy. Close other capture apps and try again.';
        case 'AbortError': return 'Preview canceled.';
        default: return 'Could not start this input. Try another source.';
    }
}

function captureFormat(Recorder,audio) {
    // Prefer MP4. Some WebM recorders omit duration, which the player needs.
    const choices=[audio?'video/mp4;codecs=avc1.42E01E,mp4a.40.2':'video/mp4;codecs=avc1.42E01E',
        'video/mp4',audio?'video/webm;codecs=vp8,opus':'video/webm;codecs=vp8','video/webm'];
    return choices.find(type=>Recorder.isTypeSupported(type));
}

// Only for this recorder's unindexed streaming WebM. Add a missing Duration
// using the browser's media clock at EOF. Preserve every track, cluster and
// timestamp. Never use elapsed wall time or an assumed frame rate.
export async function withWebmDuration(file,seconds) {
    if (file.type!=='video/webm' || !Number.isFinite(seconds) || seconds<=0 ||
        file.size+11>maxBytes) return null;
    const bytes=new Uint8Array(await file.slice(0,8192).arrayBuffer());
    let p=0;
    function vint(id) {
        const width=Math.clz32(bytes[p])-23;
        if (width>(id?4:8) || p+width>bytes.length) throw Error();
        const mask=255>>width;
        let value=bytes[p++]&(id?255:mask);
        let unknown=!id && value===mask;
        for (let i=1;i<width;i++) {
            unknown=unknown && bytes[p]===255;
            value=value*256+bytes[p++];
        }
        if (unknown) return Infinity;
        if (!Number.isSafeInteger(value)) throw Error();
        return value;
    }
    try {
        if (vint(true)!==0x1a45dfa3) return null;
        const header=vint(false);
        p+=header;
        // Require an unknown-length Segment followed immediately by Info.
        // Decline indexed files or headers needing relocated offsets.
        if (vint(true)!==0x18538067 || vint(false)!==Infinity || vint(true)!==0x1549a966) return null;
        const sizeOffset=p, size=vint(false), end=p+size;
        if (p!==sizeOffset+1 || size+11>=127 || end>bytes.length) return null;
        let scale=1e6; // Default WebM TimestampScale, nanoseconds per tick.
        while (p<end) {
            const id=vint(true), n=vint(false);
            if (p+n>end || id===0x4489 || id===0xbf) return null; // Duration or CRC already present
            if (id===0x2ad7b1) {
                if (!n || n>8) return null;
                scale=0;
                for (let i=0;i<n;i++) scale=256*scale+bytes[p+i];
                if (!scale || !Number.isSafeInteger(scale)) return null;
            }
            p+=n;
        }
        if (vint(true)!==0x1654ae6b) return null; // Tracks
        const ticks=seconds*1e9/scale;
        if (!Number.isFinite(ticks) || ticks<=0) return null;
        const field=new Uint8Array(11);
        field.set([0x44,0x89,0x88]);
        new DataView(field.buffer).setFloat64(3,ticks);
        bytes[sizeOffset]=0x80|(size+11);
        return new File([bytes.subarray(0,end),field,file.slice(end)],file.name,
            {type:file.type,lastModified:file.lastModified});
    } catch { return null; }
}

// One session per preview. Neither a late grant nor an asynchronous stop
// belonging to a canceled attempt may replace a later recording.
import {offerRecovery} from './recover.js';
import {armClocks} from './first-clock.js';
import {beginCaptureStore} from './capture-store.js';
export function createCapture(report,{devices=navigator.mediaDevices,Recorder=MediaRecorder,storage=null,
    clock=globalThis}={}) {
    let current;
    function clear(s) {
        s.clocks?.close();
        clock.clearTimeout(s.timer);
        if (!s.stream) return;
        devices.removeEventListener?.('devicechange',s.changed);
        s.stream.removeEventListener?.('removetrack',s.changed);
        s.stream.removeEventListener?.('inactive',s.ended);
        for (const t of s.tracks) t.removeEventListener('ended',s.ended);
        releaseCaptureTracks(s.stream,s.tracks);
        s.stream=null;
    }
    function cancel(preserve=false) {
        const s=current;
        current=null;
        if (!s) return;
        s.snapshotAbort?.abort();
        clear(s);
        const r=s.recorder;
        if (r) {
            r.ondataavailable=r.onerror=r.onstop=null;
            try { if (r.state!=='inactive') r.stop(); } catch { /* tracks already released */ }
        }
        if(preserve===true)s.store?.retain();else s.store?.cancel();
        s.chunks.length=0;
    }
    function fail(s,note,reported=false) {
        if (current!==s) return;
        const interrupted=!!s.store;
        if(interrupted&&!reported)note+=s.store.recovery();
        cancel(true);
        report({state:'error',note,interrupted});
    }
    async function preview(source,audio=false) {
        cancel();
        const s=current={source,chunks:[],bytes:0};
        report({state:'request',note:'Waiting for permission…'});
        try {
            if (!captureSources.includes(source)) throw Error();
            const video=source==='user'||source==='environment'?{facingMode:{exact:source}}:true;
            const stream=await (source==='display'?devices.getDisplayMedia({video,audio}):
                devices.getUserMedia({video,audio}));
            if (current!==s) return releaseCaptureTracks(stream);
            s.stream=stream;
            s.tracks=stream.getTracks().filter(t=>t.readyState==='live');
            if (!stream.getVideoTracks().some(t=>t.readyState==='live'))
                return fail(s,'No live picture. Choose another input.');
            s.ended=()=>{
                if (s!==current || !s.stream) return;
                if (s.recorder) stop('Input interrupted. Check the partial clip.','input');
                else fail(s,'Input interrupted. Check your source and start a new preview.');
            };
            // A devicechange can be unrelated. Check only the granted tracks,
            // without querying device names or opening a replacement input.
            s.changed=()=>{
                const tracks=stream.getTracks();
                if (s.tracks.some(t=>t.readyState==='ended' || !tracks.includes(t))) s.ended();
            };
            for (const t of s.tracks) t.addEventListener('ended',s.ended);
            stream.addEventListener?.('inactive',s.ended);
            stream.addEventListener?.('removetrack',s.changed);
            devices.addEventListener?.('devicechange',s.changed);
            const sound=stream.getAudioTracks().some(t=>t.readyState==='live');
            if (audio && source!=='display' && !sound)
                return fail(s,'No live microphone. Check the microphone and start preview again.');
            s.mimeType=captureFormat(Recorder,sound);
            if (!s.mimeType) return fail(s,'This browser cannot record MP4 or WebM.');
            report({state:'preview',stream,note:sound?'Sound included. Preview is muted.':
                audio?'No audio track was shared. Video only.':'Video only.'});
        } catch (error) { fail(s,captureError(error)); }
    }
    function record(toStorage=false,target=0) {
        const s=current;
        if (!s?.stream || s.recorder) return;
        s.changed(); // A device may disappear just before Record.
        if (s!==current) return;
        try {
            if(toStorage&&![0,8000000,20000000,40000000].includes(target))return fail(s,'Select a supported recording target.');
            const r=s.recorder=new Recorder(s.stream,{mimeType:s.mimeType,
                ...(toStorage?{videoKeyFrameIntervalDuration:target?500:1000}:{}),
                ...(toStorage&&target?{videoBitsPerSecond:target}:{})});
            r.onerror=event=>{
                // A track change may signal an error before the final chunk
                // and stop. Other errors (including loss of access) fail closed.
                if (event?.error?.name==='InvalidModificationError') s.ended();
                else fail(s,'Recording failed. Try another input or a shorter clip.');
            };
            r.ondataavailable=({data})=>{
                if (s!==current || !data?.size) return;
                const actual=(s.recorder?.mimeType || data.type || s.mimeType).split(';')[0].trim().toLowerCase();
                if(s.store){
                    if(actual!==s.storedType)return fail(s,'The recorder changed type. Both decks are unchanged.');
                    s.store.append(data);
                    return;
                }
                s.bytes+=data.size;
                if (s.bytes>maxBytes) return fail(s,'Recorder output exceeded 256 MiB. The tape is unchanged.');
                s.chunks.push(data);
                // Leave space for the final recorder flush. Timeslices are
                // advisory. Never truncate an unexpected oversized chunk.
                if (s.bytes+data.size>=maxBytes) stop('Stopped near 256 MiB to finish the file.');
            };
            r.onstop=()=>{
                if (s!==current) return;
                s.snapshotAbort?.abort();
                if(s.store){
                    if(!s.note){
                        s.note='Input interrupted. Check the partial take.';
                        clear(s);
                        report({state:'stopping',note:'Checking the saved recording…'});
                        s.timer=clock.setTimeout(()=>fail(s,'Storage did not finish. Both decks are unchanged.'),10000);
                    }
                    return s.store.stop(s.stopReason || 'input');
                }
                if (!s.bytes) return fail(s,'No video was recorded. Try a longer take.');
                const type=(r.mimeType||s.chunks[0].type||s.mimeType).split(';')[0].trim().toLowerCase();
                if (type!=='video/mp4' && type!=='video/webm') return fail(s,'Unsupported recording format.');
                const stamp=Date.now(), name=(s.source==='display'?'screen':'camera')+'-'+stamp+'.'+type.slice(6);
                const file=new File(s.chunks,name,{type,lastModified:stamp});
                cancel();
                report({state:'ready',file,note:s.note||'Recording ended early. Check the partial clip.'});
            };
            if(toStorage){
                const type=s.storedType=s.mimeType.split(';')[0].trim().toLowerCase();
                if(type!=='video/mp4')return fail(s,'This browser cannot record an MP4 to storage. Turn off browser storage and preview again for WebM.');
                const name=(s.source==='display'?'screen':'camera')+'-'+Date.now()+'.'+type.slice(6);
                report({state:'arming',note:'Waiting for the selected input and storage…'});
                s.clocks=armClocks(s.stream,storage?.observe);
                s.store=beginCaptureStore({...(storage||{}),name,type,
                    async onOpen(){
                        const ready=await s.clocks.ready;
                        if(current!==s||s.note)return s.store.cancel();
                        if(ready==='failed'||ready==='timeout')return fail(s,'The input did not provide steady timestamps. Preview it again. Both decks are unchanged.');
                        try{
                            s.clocks.start();
                            r.start(250);
                            report({state:'recording',stream:s.stream,note:(storage?.directory?'Folder '+storage.directory.name+' selected. Disk space unknown. ':'Browser storage selected. ')+(target?'Target '+target/1e6+' Mb/s. ':'')+
                                (ready==='unmeasured'?'Input timestamps unavailable. ':'')+'Stop before leaving this tab.'});
                        }catch{fail(s,'Could not start recording. Both decks are unchanged.')}
                    },
                    onReady(file,abandon){
                        if(current!==s)return;
                        cancel();
                        report({state:'ready',file,abandon,note:(storage?.directory?'Saved in '+storage.directory.name+'. ':'')+(s.note||'Check the partial take.')});
                    },
                    onReserve(unknown){
                        if(s!==current)return;
                        if(unknown)stop('Browser quota became unavailable. Stopped early to finish this recording.','quota-unknown');
                        else stop('Low browser quota. Stopped early to finish this recording.','reserve');
                    },
                    onError(note){fail(s,note,true)}
                });
                return;
            }
            r.start(1000);
            report({state:'recording',stream:s.stream,note:'Recording locally…'});
        } catch { fail(s,'Could not start the recorder. Try another input.'); }
    }
    function stop(note='Recording finished.',reason='manual') {
        const s=current;
        if (!s?.recorder || s.note) return;
        if(s.store && s.recorder.state==='inactive')return fail(s,'Recording was interrupted before it started.');
        s.snapshotAbort?.abort();
        s.note=note;s.stopReason=reason;
        clear(s);
        report({state:'stopping',note:s.store?'Waiting for storage to confirm the file…':'Finishing the file…'});
        // Keep receiving chunks through the final dataavailable event.
        s.timer=clock.setTimeout(()=>fail(s,s.store?'Storage did not confirm completion. Both decks are unchanged.':'The recorder did not finish. Try a shorter clip.'),10000);
        try { if (s.recorder.state!=='inactive') s.recorder.stop(); }
        catch { fail(s,'Could not finish the recording. Try a shorter clip.'); }
    }
    async function snapshot({signal}={}) {
        if(signal?.aborted)throw new DOMException('Preview cancelled.','AbortError');
        const s=current;
        if(storage?.reviewSnapshot!==true || !s?.store || s.note || s.recorder?.state!=='recording')
            throw Error('Preview is unavailable.');
        if(s.snapshotAbort)throw Error('A preview request is already pending.');
        const controller=s.snapshotAbort=new AbortController();
        const abort=()=>controller.abort();
        signal?.addEventListener('abort',abort,{once:true});
        try {
            const blob=await s.store.snapshot({signal:controller.signal});
            if(controller.signal.aborted || current!==s || s.note || s.recorder?.state!=='recording')
                throw new DOMException('Preview no longer available.','AbortError');
            return blob;
        } finally {
            signal?.removeEventListener('abort',abort);
            if(s.snapshotAbort===controller)s.snapshotAbort=null;
        }
    }
    return {preview,record,stop,cancel,snapshot,interrupt:()=>current?.ended?.(),get bytes(){return current?.store?.written??current?.bytes??0;},
        get pendingMs(){return current?.store?.pendingMs??null;}};
}

// Stream only this reviewed recording to the Mac. No file paths or
// picker grants cross the bridge. One outstanding chunk bounds memory.
export async function importTake(bridge,side,file,signal,progress,commit) {
    const match=/^(camera|screen)-(\d{13})\.mp4$/.exec(file.name);
    if (!match || file.type!=='video/mp4' || !file.size || file.size>maxBytes) throw Error();
    const send=message=>bridge.postMessage(message);
    const size=file.size, stride=384*1024;
    signal.throwIfAborted();
    const token=await send({op:'startTake',side,size,kind:match[1],stamp:Number(match[2])});
    if (!token || typeof token!=='string') throw Error();
    let selected=false;
    try {
        for (let offset=0;offset<size;offset+=stride) {
            signal.throwIfAborted();
            const data=await new Promise((resolve,reject)=>{
                const reader=new FileReader();
                reader.onload=()=>resolve(reader.result.split(',')[1]);
                reader.onerror=reader.onabort=()=>reject(Error());
                reader.readAsDataURL(file.slice(offset,offset+stride));
            });
            signal.throwIfAborted();
            if (await send({op:'appendTake',token,offset,data})!==true) throw Error();
            progress(Math.min(offset+stride,size),size);
        }
        signal.throwIfAborted();
        if (!commit()) throw Error();
        selected=await send({op:'select',source:'take',side,token})===true;
        if (!selected) throw Error();
    } finally {
        if (!selected) await send({op:'discardTake',token}).catch(()=>{});
    }
}

export function openCamera(side,validSize,load,desktop,available,onRecording=()=>{},options={}) {
    const el=id=>document.getElementById('camera-'+id);
    const dialog=el('picker'), source=el('source'), audio=el('audio'), video=el('video');
    const start=el('preview'), record=el('record'), stop=el('stop'), use=el('load');
    const note=el('note'), save=el('save'), deck=side.toUpperCase();
    if (dialog.open) return;
    const cancel=el('cancel'), retry=el('retry'), keep=el('keep');
    let file, url, timer, reviewTimer, transfer, committing=false;
    const storage=el('store'), storageLabel=el('store-label');
    const reviewOpt=el('review-opt'), reviewOptLabel=el('review-opt-label');
    const reviewButton=el('review'), returnButton=el('return'), reviewVideo=el('review-video'), reviewNote=el('review-note');
    let snapshotRequest, snapshotURL, snapshotTimer, recordingReview=false;
    reviewOpt.checked=false;reviewOptLabel.hidden=true;
    function clearSnapshot() {
        clearTimeout(snapshotTimer);snapshotTimer=null;
        snapshotRequest?.abort();snapshotRequest=null;
        reviewVideo.pause();reviewVideo.removeAttribute('src');reviewVideo.load();
        if(snapshotURL) URL.revokeObjectURL(snapshotURL);
        snapshotURL=null;reviewVideo.hidden=true;returnButton.hidden=true;
        reviewNote.textContent='';
        if(recordingReview) { video.hidden=false;reviewButton.hidden=false; }
    }
    reviewButton.onclick=async()=>{
        if(!recordingReview || snapshotRequest) return;
        const request=snapshotRequest=new AbortController();
        reviewButton.hidden=true;returnButton.hidden=false;
        reviewNote.textContent='Preparing recorded start…';
        snapshotTimer=setTimeout(()=>{
            clearSnapshot();
            reviewNote.textContent='Review timed out. Recording continues. Try again.';
        },8000);
        try {
            const blob=await capture.snapshot({signal:request.signal});
            if(snapshotRequest!==request || !recordingReview) return;
            if(!blob) { clearSnapshot();reviewNote.textContent='No recorded start is available yet. Try again shortly.';return; }
            if(blob.type!=='video/mp4' || blob.size>8*1024*1024) throw Error('Invalid review');
            let complete=false;
            try { complete=fragmentPrefix(new Uint8Array(await blob.arrayBuffer()))===blob.size; } catch {}
            if(snapshotRequest!==request || !recordingReview) return;
            if(!complete) { clearSnapshot();reviewNote.textContent='Recorded start is not ready or cannot be reviewed. Try again shortly. Recording continues.';return; }
            snapshotURL=URL.createObjectURL(blob);
            reviewVideo.src=snapshotURL;reviewVideo.load();
        } catch(error) {
            if(snapshotRequest!==request || !recordingReview) return;
            clearSnapshot();
            reviewNote.textContent='Review unavailable. Recording continues.';
        } finally { if(snapshotRequest===request) snapshotRequest=null; }
    };
    returnButton.onclick=clearSnapshot;
    reviewVideo.oncanplay=()=>{
        if(!recordingReview || !snapshotURL) return;
        clearTimeout(snapshotTimer);snapshotTimer=null;
        reviewVideo.hidden=false;video.hidden=true;
        reviewNote.textContent='Recorded start · playback is muted. Recording continues.';
    };
    reviewVideo.onerror=()=>{
        if(!recordingReview || !snapshotURL) return;
        clearSnapshot();
        reviewNote.textContent='Review playback unavailable. Recording continues.';
    };
    const canWrite=!desktop && typeof Worker==='function';
    const canStore=canWrite && !!navigator.storage?.getDirectory && !!navigator.storage?.estimate;
    const bitrate=el('bitrate'),rateLabel=el('bitrate-label');
    storage.checked=false;bitrate.value='0';rateLabel.hidden=true;
    storageLabel.hidden=!canStore;
    storage.disabled=!canStore;
    const help=el('help'),originalHelp=help.textContent;
    const destination=el('destination'),place=el('destination-note');
    const folderReady=canWrite&&typeof window.showDirectoryPicker==='function';
    const settings={...options.storage,directory:null};
    const capture=createCapture(show,{...options,storage:settings});
    let opening=false,closed=false,needsDestination=false;
    destination.disabled=false;destination.hidden=!folderReady;
    place.textContent='';place.hidden=true;
    destination.textContent='Choose folder to record';
    function chooseOther(){
        settings.directory=null;
        storage.disabled=!canStore;
        storage.checked=false;
        needsDestination=false;
        destination.textContent='Choose folder to record';
        place.hidden=true;
        rateLabel.hidden=bitrate.disabled=true;
        reviewOptLabel.hidden=true;reviewOpt.checked=false;
        help.textContent=originalHelp;
        start.disabled=false;
    }
    const canReconnect=folderReady&&typeof DataTransferItem!=='undefined'&&
        typeof DataTransferItem.prototype.getAsFileSystemHandle==='function';
    const folderHint='Drop one previously authorized folder here to reconnect. The browser cannot report its free disk space.';
    function suggestDrop(){
        place.hidden=!canReconnect;
        place.textContent=canReconnect?folderHint:'';
    }
    suggestDrop();
    async function connectFolder(e,dropped=false){
        if(!e.isTrusted||opening||closed||destination.disabled||destination.hidden||!dialog.open)return;
        if(!dropped&&(settings.directory||needsDestination)){chooseOther();suggestDrop();return}
        // Never retain a previous target when the replacement grant is unavailable.
        opening=true;needsDestination=true;settings.directory=null;
        destination.disabled=storage.disabled=start.disabled=true;
        rateLabel.hidden=bitrate.disabled=true;
        reviewOptLabel.hidden=true;reviewOpt.checked=false;
        storage.checked=false;place.hidden=false;
        help.textContent=originalHelp;
        destination.textContent='Return to clip settings';
        place.textContent=dropped?'Checking the folder’s write access.':'Choose a writable local folder.';
        const current=()=>!closed&&dialog.open&&!destination.hidden;
        try{
            const items=dropped&&e.dataTransfer?.items;
            if(dropped&&(!canReconnect||items?.length!==1||items[0].kind!=='file'))
                throw Error();
            const dir=await (dropped?items[0].getAsFileSystemHandle():window.showDirectoryPicker({mode:'readwrite'}));
            if(!current())return;
            if(dir?.kind!=='directory')throw Error();
            const access=await dir.queryPermission({mode:'readwrite'});
            if(!current())return;
            if(access!=='granted'){
                place.textContent='No write access to '+dir.name+'. Return to clip settings and choose a writable folder. Use Open recording folder to review an existing take.';
                return;
            }
            settings.directory=dir;needsDestination=false;
            rateLabel.hidden=bitrate.disabled=false;
            reviewOptLabel.hidden=false;
            place.textContent='Recording folder · '+dir.name+'. A new folder will hold this take. Disk space is unknown. Stop early to finish.';
            help.textContent='Files stay in the folder even when you close this panel. Reopen the individual recording folder to check a saved take.';
        }catch{
            if(current())place.textContent='No writable folder selected. Return to clip settings before you record.';
        }finally{
            opening=false;
            if(current()){destination.disabled=false;start.disabled=needsDestination;}
        }
    }
    destination.onclick=e=>connectFolder(e);
    if(canReconnect){
        destination.ondragover=e=>e.preventDefault();
        destination.ondrop=e=>{e.preventDefault();e.stopPropagation();void connectFolder(e,true);};
    }
    let endRecovery;
    function detach() {
        recordingReview=false;clearSnapshot();reviewButton.hidden=true;
        clearInterval(timer);
        clearTimeout(reviewTimer);
        retry.hidden=true;
        retry.onclick=null;
        video.onloadedmetadata=video.onloadeddata=video.onerror=video.onseeked=null;
        video.ondurationchange=video.onresize=null;
        video.pause();
        video.srcObject=null;
        video.removeAttribute('src');
        video.load();
        if (url) URL.revokeObjectURL(url);
        file=url=null;
        save.removeAttribute('href');
        save.hidden=true;
        video.controls=false;
        video.hidden=true;
    }
    function review(clip,text,probe=true) {
        let knownAtMetadata=false, checking=false;
        file=clip;
        video.hidden=save.hidden=false;
        url=URL.createObjectURL(file);
        save.href=url;
        save.download=file.name;
        const reviewURL=url;
        const current=()=>file===clip && url===reviewURL;
        const timed=()=>Number.isFinite(video.duration) && video.duration>0;
        let settled=false;
        note.textContent=text+' Checking your recording…';
        video.controls=true;
        function failed() {
            if (!current() || transfer) return;
            clearTimeout(reviewTimer);
            settled=true;
            video.onseeked=null;
            use.disabled=use.hidden=true;
            retry.hidden=false;
            note.textContent=text+' Preview unavailable. Retry or save the clip. Your tape is unchanged.';
        }
        retry.onclick=()=>{
            if (!current()) return;
            detach();
            use.hidden=false;
            review(clip,text,probe);
            // A tap can start decoding on phones that defer media preloading.
            video.play().catch(()=>{});
        };
        reviewTimer=setTimeout(failed,10000);
        video.onerror=failed;
        function ready() {
            if (!current() || settled) return;
            if (!validSize(video,false) || !timed()) return failed();
            clearTimeout(reviewTimer);
            settled=true;
            note.textContent=text+' '+video.duration.toFixed(1)+' s · '+(file.size/MiB).toFixed(2)+' MiB'+
                (desktop && clip.name.startsWith('camera-') && side==='a' ?
                    '. For matching size and timing, choose Source for frame size and fps when encoding B.' : '');
            use.disabled=false;
        }
        // Phones can defer loadeddata until Play. Start from the metadata
        // and also watch for dimensions or a finite duration arriving later.
        video.onloadedmetadata=()=>{
            if (!current() || settled) return;
            knownAtMetadata=timed();
            video.ondurationchange=video.onresize=()=>checkRecording();
            checkRecording();
        };
        video.onloadeddata=()=>checkRecording(true);
        // Check the streaming header even if a short WebM already has a
        // finite duration. The deck must know it at metadata time on reopen.
        const beyond=Number.MAX_SAFE_INTEGER/1e6;
        async function finalizeWebm() {
            if (!current() || settled || checking) return;
            checking=true;
            video.onseeked=null;
            if (!timed() || video.duration>=beyond) return failed();
            const fixed=await withWebmDuration(clip,video.duration).catch(()=>null);
            if (!current() || settled) return;
            if (!fixed) return knownAtMetadata ? ready() : failed();
            detach();
            review(fixed,text+' WebM duration read from the recording.',false);
        }
        function checkRecording(loaded=false) {
            if (!current() || settled || checking) return;
            if (!validSize(video,false)) {
                if (loaded) failed();
                return;
            }
            if (!probe || clip.type!=='video/webm') {
                if (knownAtMetadata) ready();
                else if (loaded) failed();
                return;
            }
            note.textContent='Checking the WebM timing…';
            if (timed()) return void finalizeWebm();
            if (video.duration!==Infinity) {
                if (loaded) failed();
                return;
            }
            // Seek past EOF once to scan the recording. Only use media
            // duration, never the seek destination or the elapsed display.
            if (video.onseeked) return;
            video.onseeked=finalizeWebm;
            try { video.currentTime=beyond; } catch { failed(); }
        }
        video.src=url;
    }
    let discardOwned;
    function show({state,note:text='',stream,file:clip,abandon,interrupted=false}) {
        // Keep local inference suspended while storage opens and through the final flush.
        onRecording(state==='arming' || state==='recording' || state==='stopping');
        if(interrupted&&settings.directory){
            // Never reuse a failed folder grant or switch to another route silently.
            settings.directory=null;needsDestination=true;
            destination.textContent='Return to clip settings';
            place.hidden=false;place.textContent='Choose the folder again before a new recording.';
            help.textContent='Saved parts stay in place. Reopen the individual recording folder for review.';
        }
        if(abandon&&!settings.directory)discardOwned=abandon;
        keep.hidden=!(state==='ready'&&discardOwned);
        if(!keep.hidden)text+=' Keep in browser to reopen from Tuner. Save a clip before clearing site data.';
        if (state!=='recording' && state!=='arming') detach();
        const ready=state==='ready', locked=['request','arming','recording','stopping'].includes(state);
        destination.hidden=!folderReady||locked||ready||state==='preview';
        if(!needsDestination&&!settings.directory&&!opening)place.hidden=destination.hidden||!canReconnect;
        storage.disabled=!canStore||locked||ready||opening||needsDestination||!!settings.directory;
        bitrate.disabled=locked||ready||(!storage.checked&&!settings.directory);
        audio.disabled=source.disabled=locked||ready;
        el('settings').hidden=el('help').hidden=ready || state==='stopping' || state==='recording';
        cancel.textContent=settings.directory?(ready?'Close':'Cancel'):(ready || state==='recording' || state==='stopping' ? 'Discard' : 'Cancel');
        if (ready) dialog.querySelector('.capture-body').scrollTop=0;
        start.hidden=locked||ready||state==='preview';
        if(needsDestination)start.disabled=true;
        record.hidden=state!=='preview';
        stop.hidden=state!=='recording';
        use.hidden=!ready;
        use.disabled=true;
        note.textContent=text;
        el('elapsed').textContent='';
        if (state==='preview') {
            video.muted=true;
            video.hidden=false;
            video.srcObject=stream;
            record.disabled=true;
            const describe=()=>{
                if (video.srcObject!==stream || record.hidden) return;
                const w=video.videoWidth, h=video.videoHeight;
                if (!w || !h) { note.textContent=text; return; }
                let a=w, b=h;
                while (b) [a,b]=[b,a%b];
                const label=text+' Preview '+w+' × '+h+' · '+(w/a)+':'+(h/a)+'.';
                if (note.textContent!==label) note.textContent=label;
            };
            video.onresize=describe;
            video.onloadeddata=()=>{record.disabled=false;describe();};
            video.onerror=()=>{if (video.srcObject===stream) capture.interrupt();};
            video.play().catch(()=>{if(video.srcObject===stream)video.onerror?.();});
        } else if (state==='recording') {
            recordingReview=settings.reviewSnapshot===true && !!(storage.checked||settings.directory);
            reviewButton.hidden=!recordingReview;
            const began=performance.now();
            const initialQuality=video.getVideoPlaybackQuality?.();
            const tick=()=>{
                const t=Math.floor((performance.now()-began)/1000);
                const time=[Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(pad).join(':');
                const stored=storage.checked||settings.directory;
                const wait=capture.pendingMs;
                const suffix=stored?' bytes confirmed'+(wait===null?'':' · New data pending'):' bytes / 256 MiB';
                const quality=video.getVideoPlaybackQuality?.();
                const total=quality?.totalVideoFrames-initialQuality?.totalVideoFrames;
                const dropped=quality?.droppedVideoFrames-initialQuality?.droppedVideoFrames;
                const preview=total>0&&dropped>=0&&dropped<=total?
                    ' · '+(total-dropped).toLocaleString()+' preview frames shown'+
                    (dropped?' · '+dropped.toLocaleString()+' preview frames dropped':''):'';
                const target=settings.directory?'Folder: '+settings.directory.name:storage.checked?'Browser storage':'Short clip';
                el('elapsed').textContent=time+' · '+capture.bytes.toLocaleString()+suffix+' · '+target+preview+
                    (preview?' · Preview counts are not written frames':'');
                // Only update the live status on transitions. Never stop a healthy slow writer here.
                const status=wait!==null&&wait>=2000?
                    text+' Storage has not confirmed recent data. If this continues, press Stop and check the recording.':text;
                if(note.textContent!==status)note.textContent=status;
            };
            tick();
            timer=setInterval(tick,250);
        } else if (ready) review(clip,text);
        if(interrupted&&dialog.open&&!closed)resumeRecovery();
    }
    function reset() {
        capture.cancel();
        el('sound').textContent=source.value==='display'?'Include shared audio if available':'Include microphone';
        show({state:'idle',note:'Start preview to request access. Nothing is recorded until you press Record.'});
    }
    // Only the explicit Discard action removes a browser recording.
    // Dismissing the dialog or leaving the page preserves committed data.
    function close(preserve=true) {
        if (committing) return;
        closed=true;destination.onclick=destination.ondragover=destination.ondrop=null;
        endRecovery?.();
        transfer?.abort();
        capture.cancel(preserve===true);
        onRecording(false);
        keep.hidden=true;
        keep.onclick=null;
        const drop=preserve?null:discardOwned;
        discardOwned=null;
        help.textContent=originalHelp;
        detach();
        if(drop)void drop();
        window.removeEventListener('pagehide',leave);
        if (dialog.open) dialog.close();
    }
    for(const option of source.options) option.disabled=option.value==='display'?
        !navigator.mediaDevices?.getDisplayMedia:!navigator.mediaDevices?.getUserMedia;
    source.value=Array.from(source.options).find(o=>!o.disabled).value;
    audio.checked=false;
    source.onchange=()=>{audio.checked=false;reset();};
    audio.onchange=reset;
    storage.onchange=()=>{
        rateLabel.hidden=bitrate.disabled=!storage.checked;
        reviewOptLabel.hidden=!storage.checked;
        if(!storage.checked)reviewOpt.checked=false;
        help.textContent=storage.checked?'Uses this site’s browser quota, not a chosen disk folder. Stops early if quota is low or unknown. Stop before closing. Interrupted recordings may be partial.':originalHelp;
    };
    el('title').textContent='Tuner · Deck '+deck;
    use.textContent='Use recording on '+deck;
    start.onclick=e=>{if (e.isTrusted&&!opening&&!needsDestination){endRecovery?.();void capture.preview(source.value,audio.checked)}};
    record.onclick=e=>{if (e.isTrusted) { settings.reviewSnapshot=reviewOpt.checked && !!((canStore && storage.checked)||settings.directory);capture.record(!!((canStore && storage.checked)||settings.directory),Number(bitrate.value)); }};
    stop.onclick=()=>capture.stop();
    cancel.disabled=false;
    use.onclick=async event=>{
        if (!event.isTrusted || !file || use.disabled) return;
        if (!available()) { note.textContent='The deck is busy or changed. Save this take and reopen it later.'; return; }
        const clip=file;
        if (desktop) {
            video.pause();
            use.disabled=true;
            transfer=new AbortController();
            note.textContent='Preparing recording on this Mac…';
            try {
                await importTake(desktop,side,clip,transfer.signal,(done,size)=>{
                    if (file===clip) note.textContent='Loading '+deck+' · '+Math.round(100*done/size)+'%';
                },()=>{
                    if (file!==clip || !available()) return false;
                    note.textContent='Checking the recording…';
                    cancel.disabled=committing=true;
                    return true;
                });
            } catch {
                if (file===clip) {
                    note.textContent='Could not load this recording on '+deck+'. The tape is unchanged. Retry or save the clip.';
                    use.disabled=false;
                }
                return;
            } finally {
                transfer=null;
                if (file===clip) cancel.disabled=committing=false;
            }
        }
        if (file!==clip) return;
        discardOwned=null;
        close();
        load(clip);
    };
    keep.onclick=event=>{
        if(event.isTrusted&&!keep.hidden&&discardOwned)close();
    };
    cancel.onclick=()=>close(false);
    dialog.oncancel=event=>{event.preventDefault();close();};
    dialog.onclose=()=>{if (!dialog.open) close();};
    function leave(){close()}
    window.addEventListener('pagehide',leave);
    reset();
    dialog.showModal();
    function resumeRecovery(){
        if(!canStore)return;
        endRecovery?.();
        endRecovery=offerRecovery(dialog,start,(clip,parts,ending)=>{
            if(!dialog.open)return;
            endRecovery?.();
            show({state:'ready',file:clip,note:ending+' Saved recording checked. '+parts+' storage '+(parts===1?'part.':'parts joined.')+' Review before loading.'});
            cancel.textContent='Close';
        },()=>opening||needsDestination);
        if(needsDestination)start.disabled=true;
    }
    resumeRecovery();
}
