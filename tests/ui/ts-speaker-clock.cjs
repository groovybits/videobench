// Exercise the real solo transport with deterministic media and paint clocks.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const src = readFileSync(join(__dirname,'../../lab/videobench/scopes.js'),'utf8');
const transportCode = (src.slice(src.indexOf('function icon('),src.indexOf('// Displays')) +
    src.slice(src.indexOf('export function transport('),src.indexOf('export async function withWebmDuration')))
    .replaceAll('export ','')
    .replace("import('./quick-encode.js?v=studio1815')",'Promise.resolve(aacModule)');

async function setup(side,codec,starts=true,metadata=true,host={}){
    const keys = new Map();
    const playTimes=[], pcmStarts=[], contexts=[], timers=new Map();
    const hz=16000, duration=8;
    const wave=Buffer.alloc(44+duration*hz*4);
    wave.write('RIFF');wave.writeUInt32LE(wave.length-8,4);
    wave.write('WAVEfmt ',8);wave.writeUInt32LE(16,16);
    wave.writeUInt16LE(1,20);wave.writeUInt16LE(2,22);
    wave.writeUInt32LE(hz,24);wave.writeUInt32LE(hz*4,28);
    wave.writeUInt16LE(4,32);wave.writeUInt16LE(16,34);
    wave.write('data',36);wave.writeUInt32LE(wave.length-44,40);
    wave.writeInt16LE(8192,44+hz*4);
    const input=new Blob(codec==='AAC'?[]:[wave],{type:codec==='AAC'?'audio/mp4':'audio/wav'});
    let now=0, frame, picture=0, audio, insideGesture=false;
    const element = (text,id)=>({
        id,textContent:text,attributes:{},
        setAttribute(name,value){this.attributes[name]=value},
        addEventListener(name,fn){this[name]=()=>{
            insideGesture=true;
            try { fn({type:name}); }
            finally { insideGesture=false; }
        }},
        append(...children){for(const child of children)if(child.id)keys.set(child.id,child)},
        insertBefore(child){this.append(child)},add(){},dispatchEvent(){}
    });
    const byId=id=>{
        if(!keys.has(id))keys.set(id,element('',id));
        return keys.get(id);
    };
    const transport=vm.runInNewContext(transportCode+'\ntransport',{
        make:(_tag,text)=>element(text),
        document:{createElementNS:()=>element(),getElementById:byId,
            querySelector:()=>element(),addEventListener(){}},
        window:element(),monitorSize(){},macHost:false,
        Event:class{},Option:class{},counter:()=>'',rack:()=>()=>{},
        performance:{now:()=>now},playbackFrame:fn=>{frame=fn;return ()=>{frame=null}},
        setTimeout(fn,ms){const id=Symbol();timers.set(id,{fn,at:now+ms});return id},
        clearTimeout(id){timers.delete(id)},AbortController,URL:{createObjectURL:()=>'blob:synthetic'},
        aacModule:{transportAudioPreview:async()=>input},
        readTransportPCM:async()=>({wave:input,sourceChannels:codec==='AC-3'?6:2}),
        webkit:{messageHandlers:host.catalyst?{videoBenchAAC:{postMessage(){}}}:{}},
        AudioContext:class {
            state='suspended';
            constructor(){contexts.push(this)}
            get currentTime(){return now/1000}
            resume(){
                assert.equal(insideGesture,true);
                this.state='running';
                return Promise.resolve();
            }
            close(){this.state='closed';return Promise.resolve()}
            async decodeAudioData(bytes){
                assert.deepEqual(Buffer.from(bytes),wave);
                await host.decode;
                return {duration:host.duration??duration,numberOfChannels:2,sampleRate:48000};
            }
            createGain(){return {connect(){},gain:{
                cancelScheduledValues(){},setValueAtTime(){},setTargetAtTime(value){this.value=value}
            }}}
            createBufferSource(){return {
                playbackRate:{},
                connect(gain){this.gain=gain},
                start(_time,target,span){pcmStarts.push({target,span,gain:this.gain.gain.value,node:this})},
                stop(){this.stopped=true}
            }}
        },
        Audio:class {
            constructor(){audio=this;this.paused=true;this.currentTime=0;this.duration=8;this.readyState=0}
            play(){
                playTimes.push(this.currentTime);
                if(!starts)return new Promise(()=>{});
                this.paused=false;
                return Promise.resolve();
            }
            pause(){this.paused=true} removeAttribute(name){delete this[name]}
            load(){
                if(!this.src)return;
                this.networkState=2;
                this.onloadstart?.({type:'loadstart'});
                if(host.abort)this.onabort?.({type:'abort'});
                if(host.error){
                    this.error={message:'Synthetic media failure.'};
                    this.onerror?.({type:'error'});
                }
                if(!metadata)return;
                setImmediate(()=>{
                    this.readyState=4;
                    this.onloadedmetadata?.();
                });
            }
        }
    });
    const deck=side==='a'?0:1;
    const samples=Array.from({length:200},(_,i)=>({timeUs:i*40000}));
    const result={sequences:[samples,samples],metadata:[{ts:true,duration:8},{ts:true,duration:8}]};
    const file={}, program={file,program:1}, choice={codec,pid:257};
    const player=transport({getResult:()=>result,files:{[side]:file},levels:{preview(){}},
        transportProgram:()=>program,monitorTrack:()=>choice,
        seek:i=>{picture=i;player.drawSolo(deck,samples[i],i)},wipe(){}});
    function tick(count=1,ms=40){
        for(let i=0;i<count;i++){
            now+=ms;
            for(const [id,{fn,at}] of timers)if(at<=now){timers.delete(id);fn()}
            frame(now);
        }
    }
    player.drawSolo(deck,samples[0],0);
    byId('play').click();
    tick(12);
    tick(1,20);
    assert.equal(picture,12,'picture advances for 500 ms before the speaker is chosen');
    byId('sound-'+side).click();
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert.deepEqual(playTimes,metadata?[.5]:[],
        codec+' plays only after load and at the running picture cue');
    return {audio,tick,byId,playTimes,pcmStarts,contexts,get picture(){return picture}};
}

(async()=>{
    for(const [side,codec,starts] of [['a','AAC',true],['b','AC-3',false],['a','MP2',true]]){
        const player=await setup(side,codec,starts);
        player.tick(8);
        assert.equal(player.picture,12,'keep the cue during a 320 ms stall');
        player.tick(42);
        assert.equal(player.picture,13,codec+' falls back when the media clock fails to advance');
        assert.equal(player.audio.paused,true);
        assert.equal(player.audio.src,undefined,'release failed audio so it cannot start late');
        assert.equal(player.byId('play').attributes['aria-pressed'],'true');
        assert.match(player.byId('speaker-note').textContent,/Picture only/);
    }

    const unopened=await setup('a','AAC',true,false);
    const lateMetadata=unopened.audio.onloadedmetadata;
    unopened.tick(50);
    assert.equal(unopened.picture,13,'the picture resumes if metadata never arrives');
    assert.equal(unopened.audio.src,undefined);
    lateMetadata();
    assert.deepEqual(unopened.playTimes,[],'late metadata cannot start a released speaker');

    const player=await setup('b','AAC');
    player.tick(8);
    player.audio.currentTime=.62;
    player.tick();
    assert.equal(player.picture,15,'resume from media time without charging buffered wall time');
    for(let i=1;i<=50;i++){
        player.audio.currentTime=.62+i*.04;
        player.tick();
    }
    assert.equal(player.picture,65,'ongoing media progress keeps the speaker active');
    assert.equal(player.audio.paused,false);
    player.audio.duration=player.audio.currentTime;
    player.audio.ended=true;
    player.audio.paused=true;
    player.tick(2);
    assert.equal(player.picture,67,'a short track hands off immediately to the picture clock');

    const stalled=await setup('a','MP2');
    stalled.audio.currentTime=.54;
    stalled.tick();
    stalled.audio.seeking=true;
    stalled.tick(50);
    assert.equal(stalled.picture,14,'a media clock that stops after starting also releases the picture');
    assert.equal(stalled.audio.src,undefined);

    const catalyst={catalyst:true};
    for(const codec of ['MPEG-1 audio','AC-3']){
        const fallback=await setup('a',codec,true,false,{...catalyst,abort:true,error:codec==='AC-3'});
        const lateMetadata=fallback.audio.onloadedmetadata;
        fallback.tick(49);
        assert.equal(fallback.picture,12);
        assert.equal(fallback.audio.src,'blob:synthetic');
        fallback.tick();
        assert.equal(fallback.picture,13);
        assert.equal(fallback.audio.src,undefined);
        lateMetadata();
        fallback.tick(4);
        assert.equal(fallback.picture,17,'picture advances while WAV decoding is pending');
        await new Promise(setImmediate);
        const [start]=fallback.pcmStarts;
        assert.equal(start.target,.7,'fallback anchors to the current picture with subframe time');
        assert.equal(start.span,8-.7);
        assert.equal(start.gain,.65);
        assert.deepEqual(fallback.playTimes,[]);
        assert.match(fallback.byId('speaker-note').textContent,/PID 257 · PCM/);
        fallback.byId('speed').value='2';
        fallback.byId('speed').onchange();
        assert.equal(start.node.playbackRate.value,2);
        fallback.byId('sound-a').click();
        fallback.tick();
        assert.equal(start.node.stopped,true);
        assert.equal(fallback.contexts[0].state,'closed');
    }
    const native=await setup('a','AC-3',true,true,catalyst);
    assert.equal(native.contexts[0].state,'closed');
    assert.deepEqual(native.pcmStarts,[]);
    const aac=await setup('a','AAC',true,false,catalyst);
    aac.tick(50);
    assert.deepEqual(aac.contexts,[]);
    const browser=await setup('a','AC-3',true,false,{error:true});
    assert.deepEqual(browser.contexts,[]);
    assert.match(browser.byId('speaker-note').textContent,/Synthetic media failure/);

    const mismatch=await setup('a','AC-3',true,false,{...catalyst,duration:7});
    mismatch.tick(50);
    await new Promise(setImmediate);
    assert.deepEqual(mismatch.pcmStarts,[]);
    assert.match(mismatch.byId('speaker-note').textContent,/Picture only.*PCM playback clock/);

    let release;
    const decode=new Promise(resolve=>{release=resolve});
    const stale=await setup('a','AC-3',true,false,{...catalyst,decode});
    stale.tick(50);
    await new Promise(setImmediate);
    stale.byId('sound-a').click();
    release();
    await new Promise(setImmediate);
    assert.deepEqual(stale.pcmStarts,[]);
    assert.equal(stale.byId('speaker-note').textContent,'Muted');

    const timeout=await setup('a','AC-3',true,false,{...catalyst,decode:new Promise(()=>{})});
    timeout.tick(50);
    await new Promise(setImmediate);
    timeout.tick(51);
    assert.equal(timeout.picture,64);
    assert.equal(timeout.contexts[0].state,'closed');
    assert.match(timeout.byId('speaker-note').textContent,/PCM playback timed out/);
    console.log('PASS TS speaker clock and Catalyst PCM fallback');
})().catch(error=>{console.error(error);process.exitCode=1});
