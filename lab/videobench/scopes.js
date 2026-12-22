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
    header.append(make('h2','Signal monitors'),ref,enc);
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
    return (a,b,pair,position)=>{
        current=a||b?{frames:[a,b],pair,position}:null;
        ref.hidden=!!current&&!a;
        enc.hidden=!!current&&!b;
        for(const render of renders)render();
    };
}

// One audible element at a time, limited to the chosen clip. Keep audio in
// source time. Never decode an entire user track into an unbounded PCM array.
export function transport({getResult,files,seek,wipe,selectDeck}) {
    const el=id=>document.getElementById(id);
    const bank=make('div',null,'keybank');
    const video=make('div',null,'vb-group'), speaker=make('div',null,'vb-group soundkeys');
    const label=make('span','Speaker');
    const volume=make('input');
    volume.type='range';volume.id='speaker-level';volume.min='0';volume.max='100';volume.value='65';
    volume.setAttribute('aria-label','Speaker volume');
    const level=()=>Number(volume.value)/100;
    // The demo tones peak near 0.66. Keep listening levels at the original
    // gentle 0.055 ceiling without scaling the samples sent to the graphs.
    const demoGain=()=>level()/12;
    volume.oninput=()=>{
        source?.listen(sound, level());
        if(audio)audio.volume=level();
        if(toneSource)gain.gain.setTargetAtTime(demoGain(),ctx.currentTime,.012);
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
    let current=0, playing=false, loop=false, mode='wipe', sound='off', timer=0, last=0, elapsed=0, rate=1;
    let audio=null, token=0, previous=-1, ctx, toneSource, gain, changes=0;
    const lights=(group,active)=>{for(const [id,b] of Object.entries(group))b.setAttribute('aria-pressed',String(id===active))};
    // A solo timeline indexes one deck directly. Never invent a pair for playback.
    let solo=null, source=null;
    const count=()=>solo===null?getResult()?.pairs.length||0:getResult().sequences[solo].length;
    const idx=()=>{
        if(solo!==null)return current;
        const pair=getResult().pairs[current];
        return sound==='a'?pair.reference:pair.candidate;
    };
    const clip=()=>getResult()?.sequences[sound==='a'?0:1];
    const sourceTime=()=>clip()[idx()].timeUs/1e6;
    // WebKit can still have range requests in flight after pause or mute.
    // Keep at most one URL per deck for the current result. Eject, clear,
    // replacing a file or changing an in-point all reset the result.
    const audioURLs = new Map();
    function releaseAudioURLs() {
        for (const url of audioURLs.values()) URL.revokeObjectURL(url);
        audioURLs.clear();
    }
    function silence() {
        token++;
        previous=-1;
        if(audio) {
            audio.onloadedmetadata=audio.onerror=null;
            audio.pause();audio.removeAttribute('src');audio.load();audio=null;
        }
        if(toneSource){toneSource.stop();toneSource.disconnect();gain.disconnect();toneSource=null}
        if(ctx){ctx.close().catch(()=>{});ctx=null}
    }
    function announce(){
        hint.textContent=sound==='off'?'Muted': (files[sound]?'Source '+sound.toUpperCase()+' · native audio if present':'Demo tone '+sound.toUpperCase())+
            (changes?' · '+changes+' timing jump'+(changes===1?'':'s'):'');
    }
    function cueTone(buffer) {
        if(toneSource){toneSource.stop();toneSource.disconnect()}
        toneSource=ctx.createBufferSource();
        toneSource.buffer=buffer;
        toneSource.playbackRate.value=rate;
        toneSource.connect(gain);
        toneSource.start(0,sourceTime());
    }
    function startAudio() {
        silence();announce();
        if(sound==='off'||!playing)return;
        const stamp=token;
        function failed() {if(stamp===token){silence();hint.textContent='Sound unavailable · try another source or codec'}}
        try {
            if(getResult().tones){
                const {samples,sampleRate}=getResult().tones[sound==='a'?0:1];
                ctx=new AudioContext();
                const buffer=ctx.createBuffer(1,samples.length,sampleRate);
                buffer.copyToChannel(samples,0);
                gain=ctx.createGain();
                gain.gain.value=demoGain();
                gain.connect(ctx.destination);
                previous=idx();
                cueTone(buffer);
                ctx.resume().catch(failed);
                return;
            }
            const a=audio=new Audio();
            a.disableRemotePlayback=true;
            a.volume=level();a.preload='auto';a.playbackRate=rate;
            if (!audioURLs.has(sound)) audioURLs.set(sound, URL.createObjectURL(files[sound]));
            a.src=audioURLs.get(sound);
            a.onerror=failed;
            a.onloadedmetadata=()=>{if(stamp===token){a.currentTime=sourceTime();a.playbackRate=rate}};
            a.currentTime=sourceTime();previous=idx();
            a.play().catch(failed);
        } catch { failed() }
    }
    function followAudio() {
        if(!playing||sound==='off')return;
        const n=idx();
        const jumped=previous>=0 && (n!==previous+1 || Math.abs((clip()[n].timeUs-clip()[previous].timeUs)-(clock(current)-clock(current-1)))>15000);
        previous=n;
        if(jumped){
            changes++;announce();
            if(toneSource)cueTone(toneSource.buffer);
        }
        if(audio&&audio.readyState>=1&&(jumped||(!audio.seeking&&Math.abs(audio.currentTime-sourceTime())>.105))){
            audio.currentTime=sourceTime();
            if(audio.paused&&playing)audio.play().catch(()=>{});
        }
    }
    function clock(i){
        const r=getResult(),pos=Math.max(i,0);
        return solo===null?r.sequences[0][r.pairs[pos].reference].timeUs:r.sequences[solo][pos].timeUs;
    }
    function labelControls(){
        const deck=solo===0?'A':'B';
        const labels=source ? [
            [home,'Return to source starts'],
            [repeat,'Loop source playback'],
            [play,playing?'Pause playback':'Play sources']
        ] : [
            [home,solo===null?'Return to first pair':'Rewind deck '+deck],
            [repeat,solo===null?'Loop matched pairs':'Loop deck '+deck],
            [play,playing?'Pause playback':solo===null?'Play matched pairs':'Play deck '+deck]
        ];
        for(const [button,title] of labels) {
            button.title=title;button.setAttribute('aria-label',title);
        }
    }
    function stop() {
        cancelAnimationFrame(timer);playing=false;silence();source?.pause();
        play.textContent='▶';labelControls();
        play.setAttribute('aria-pressed','false');
    }
    // Replay the one measured sample, without extending its pair list, graphs or CSV.
    const replayButton=el('demo-repeat'), replayLimit=120;
    let replay=null;
    function showReplay(){
        const active=replay!==null;
        replayButton.textContent=active?'Exit 120 s replay':'▶ Replay demo for 120 s';
        replayButton.setAttribute('aria-pressed',String(active));
        el('replay').hidden=!active;
        repeat.disabled=active;
        if(!active)return;
        el('replay-label').textContent=count()+' pairs repeating';
        updateReplay();
    }
    function updateReplay(){
        const elapsedSeconds=Math.floor(replay);
        el('replay-progress').value=replay;
        el('replay-clock').textContent=pad(Math.floor(elapsedSeconds/60))+':'+pad(elapsedSeconds%60)+' / 02:00';
    }
    replayButton.addEventListener('click',()=>{
        if(!getResult()?.tones||count()<2)return;
        stop();
        replay=replay===null ? 0 : null;
        showReplay();
        seek(0);
        if(replay!==null)toggle();
    });
    function step(t){
        if(!playing)return;
        const advance=Math.max(0,t-last)*1000*rate;
        elapsed+=advance;last=t;
        if(replay!==null){
            const before=Math.floor(replay*10);
            replay=Math.min(replayLimit,replay+advance/1e6);
            if(Math.floor(replay*10)!==before)updateReplay();
            if(replay>=replayLimit){
                stop();
                el('replay-label').textContent='Replay complete';
                return;
            }
        }
        const n=count();
        // Follow the selected source clock, or A's clock for paired playback.
        const dt=current+1<n ? clock(current+1)-clock(current) : clock(current)-clock(current-1);
        if(elapsed>=dt){
            elapsed=Math.min(elapsed-dt,dt);
            if(current+1<n){seek(current+1);followAudio()}
            else if(loop||replay!==null){seek(0);if(replay===null)elapsed=0;startAudio()}
            else {stop();return}
        }
        timer=requestAnimationFrame(step);
    }
    function toggle(){
        if(playing){stop();return}
        if(source){
            playing=true;play.textContent='Ⅱ';labelControls();
            play.setAttribute('aria-pressed','true');
            source.play(rate,()=>loop);
            return;
        }
        const n=count();if(n<2)return;
        if(replay===replayLimit){replay=0;showReplay();seek(0)}
        else if(current===n-1)seek(0);
        elapsed=0;changes=0;last=performance.now();playing=true;
        play.textContent='Ⅱ';labelControls();
        play.setAttribute('aria-pressed','true');startAudio();timer=requestAnimationFrame(step);
    }
    const home=key(video,'rewind','Return to first pair','↤',()=>{
        stop();
        if(replay!==null){replay=0;showReplay()}
        if(source)source.seek(0);else seek(0);
    });
    const play=key(video,'play','Play matched pairs','▶',toggle,false);
    const repeat=key(video,'loop','Loop matched pairs','Loop',()=>{loop=!loop;repeat.setAttribute('aria-pressed',String(loop))},false);
    const speed=make('select',null,'tv-key');speed.id='speed';speed.setAttribute('aria-label','Playback speed');
    for (const v of [.25,.5,1,2])speed.add(new Option(v+'×',String(v)));
    speed.value='1';speed.onchange=()=>{
        rate=Number(speed.value);source?.speed(rate);
        if(audio)audio.playbackRate=rate;
        if(toneSource)toneSource.playbackRate.value=rate;
    };
    buttons.push(speed);video.append(speed);
    const views={};
    function setMode(name) {
        mode=name;lights(views,mode);
        modeTag.textContent=solo!==null?'DECK '+name.toUpperCase()
            :({wipe:'A / B   WIPE',a:'REF   A',b:'ENC   B',delta:'DIFF   ×8'})[mode];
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
        wipe();
    }
    for(const [id,title,text] of [['a','Reference picture','A'],['wipe','Wipe comparison','Wipe'],['b','Encoded picture','B'],['delta','Absolute difference, eight times gain','Δ×8']])
        views[id]=key(video,'mode-'+id,title,text,()=>changeMode(id),id==='wipe');
    const monitor=document.querySelector('.review');
    if(document.fullscreenEnabled)key(video,'enlarge','Toggle full screen','⛶',async()=>{
        try{if(document.fullscreenElement)await document.exitFullscreen();else await monitor.requestFullscreen()}catch{hint.textContent='Full screen unavailable'}
    });
    const sources={};speaker.append(label);
    function listen(id){
        sound=id;lights(sources,sound);changes=0;
        if(source){source.listen(sound,level());announce();return}
        if(solo!==null&&id!=='off'&&id!==mode)return selectSolo(id==='a'?0:1);
        startAudio();
    }
    for(const [id,title,text] of [['a','Listen to reference A','A'],['b','Listen to encode B','B'],['off','Mute both sources','Mute']])
        sources[id]=key(speaker,'sound-'+id,title,text,()=>listen(id),id==='off');
    speaker.append(volume,hint);buttons.push(volume);
    bank.append(video,speaker);document.querySelector('.transport').append(bank);
    for(const id of ['prev','next','timeline','jump','print'])el(id)?.addEventListener(id==='timeline'?'input':'click',stop,true);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
    window.addEventListener('beforeprint',stop);
    const rackDisplay=rack(el('instruments'));
    function draw(left,right,pair,position) {
        if(solo!==null){solo=null;stop()}
        current=position||0;
        for(const key of buttons)key.disabled=!pair;
        if(pair){
            play.disabled=getResult().pairs.length<2;
            home.disabled=current===0&&replay===null;
            repeat.disabled=replay!==null;
        }
        el('counter-a').textContent=counter(left);el('counter-b').textContent=counter(right);
        rackDisplay(left,right,pair);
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
            if(sound!=='off')sound=name;
            lights(sources,sound);
            changes=0;announce();
        }
        current=position;
        play.disabled=count()<2;home.disabled=current===0;
        el('counter-'+name).textContent=counter(sample);
        rackDisplay(side===0?sample:null,side===1?sample:null,null,current);
    }
    function activateSource(value){
        source=value;
        for(const key of buttons)key.disabled=false;
        for(const side of ['a','b'])views[side].disabled=sources[side].disabled=!files[side];
        views.delta.disabled=true;
        views.wipe.disabled=!(files.a && files.b);
        changeMode(views.wipe.disabled ? (files.a?'a':'b') : 'wipe');
        source.listen(sound,level());
        toggle();
    }
    function reset(){
        stop();source=null;replay=null;showReplay();labelControls();releaseAudioURLs();sound='off';changes=0;lights(sources,sound);announce();
        draw();changeMode('wipe');
    }
    return {draw,drawSolo,selectSolo,activateSource,reset,stop,view:()=>mode};
}
