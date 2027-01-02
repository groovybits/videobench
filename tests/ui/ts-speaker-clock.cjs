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

async function setup(side,codec,starts=true,metadata=true){
    const keys = new Map();
    const playTimes=[];
    let now=0, frame, picture=0, audio;
    const element = (text,id)=>({
        id,textContent:text,attributes:{},
        setAttribute(name,value){this.attributes[name]=value},
        addEventListener(name,fn){this[name]=fn},
        append(...children){for(const child of children)if(child.id)keys.set(child.id,child)},
        insertBefore(child){this.append(child)},add(){},dispatchEvent(){}
    });
    const byId=id=>{
        if(!keys.has(id))keys.set(id,element('',id));
        return keys.get(id);
    };
    const transport=vm.runInNewContext(transportCode+'\ntransport',{
        make:(_tag,text)=>element(text),
        document:{createElementNS:()=>element(),getElementById:byId,querySelector:()=>element(),addEventListener(){}},
        window:element(),monitorSize(){},macHost:false,
        Event:class{},Option:class{},counter:()=>'',rack:()=>()=>{},
        performance:{now:()=>now},playbackFrame:fn=>{frame=fn;return ()=>{frame=null}},
        setTimeout(){},clearTimeout(){},AbortController,URL:{createObjectURL:()=>'blob:synthetic'},
        aacModule:{transportAudioPreview:async()=>({})},readTransportPCM:async()=>({wave:{},sourceChannels:2}),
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
                if(!this.src || !metadata)return;
                setImmediate(()=>{
                    this.readyState=4;
                    this.onloadedmetadata?.();
                });
            }
        }
    });
    const deck=side==='a'?0:1;
    const samples=Array.from({length:200},(_,i)=>({timeUs:i*40000}));
    const result={sequences:[samples,samples],metadata:[{ts:true},{ts:true}]};
    const file={}, program={file,program:1}, choice={codec,pid:257};
    const player=transport({getResult:()=>result,files:{[side]:file},levels:{preview(){}},
        transportProgram:()=>program,monitorTrack:()=>choice,
        seek:i=>{picture=i;player.drawSolo(deck,samples[i],i)},wipe(){}});
    function tick(count=1,ms=40){for(let i=0;i<count;i++){now+=ms;frame(now)}}
    player.drawSolo(deck,samples[0],0);
    byId('play').click();
    tick(12);
    tick(1,20);
    assert.equal(picture,12,'picture advances for 500 ms before the speaker is chosen');
    byId('sound-'+side).click();
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert.deepEqual(playTimes,metadata?[.5]:[],codec+' plays only after load and at the running picture cue');
    return {audio,tick,byId,playTimes,get picture(){return picture}};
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
    console.log('PASS TS speaker startup, stalled clock, synchronized recovery and short track');
})().catch(error=>{console.error(error);process.exitCode=1});
