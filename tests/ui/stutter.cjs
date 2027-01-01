// Reproduce an audio decoder stalling behind the display, without a real device.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require('node:path').join(__dirname,'../../lab/videobench/scopes.js'),'utf8');
function drive(side,solo) {
    const keys={}, tracks=[], seeks=[];
    let now=0, frame, index=0;
    const element=()=>({
        setAttribute(){},insertBefore(){},add(){},append(){},dispatchEvent(){},
        addEventListener(event,fn){this[event]=fn;if(this.id)keys[this.id]=this}
    });
    class Decoder {
        constructor(){this.readyState=4;this.time=0;tracks.push(this)}
        async play(){this.paused=false}
        pause(){this.paused=true}
        removeAttribute(){} load(){}
        get currentTime(){return this.time}
        set currentTime(seconds){this.time=seconds;seeks.push(seconds)}
    }
    const transport=vm.runInNewContext(code.slice(0,code.indexOf('// Displays')) + code.slice(code.indexOf('export function transport'),code.indexOf('export async function withWebmDuration'))
        .replaceAll('export ','')+'\ntransport',{
        document:{createElementNS:element,getElementById:element,querySelector:element,addEventListener(){}},window:element(),
        setTimeout,clearTimeout,deckSignals:()=>({preview(){}}),macHost:false,monitorSize(){},Event:class{},counter:()=>'',make:element,Option:class{},rack:()=>()=>{},
        Audio:Decoder,URL:{createObjectURL:()=>''},performance:{now:()=>now},
        playbackFrame:fn=>{frame=fn;return ()=>{frame=null}},
    });
    // 25 fps, one dropped preview picture with unchanged source time.
    const samples=Array.from({length:120},(_,i)=>({timeUs:i*40000}));
    const pairs=samples.flatMap((_,i)=>i===10?[]:[{reference:i,candidate:i}]);
    const seek=i=>{
        index=i;
        if(solo) player.drawSolo(side==='a'?0:1,samples[i],i);
        else player.draw(samples[pairs[i].reference],samples[pairs[i].candidate],pairs[i],i);
    };
    const player=transport({getResult:()=>({sequences:[samples,samples],pairs}),
        files:{a:{},b:{}},seek,wipe(){}});
    seek(0);
    keys['sound-'+side].click();
    keys.play.click();
    const decoder=tracks[0];
    decoder.onloadedmetadata();
    // Initial quarter-second buffering, a second stall, then catch up after a late paint.
    for (const [ms,media] of [[250,0],[400,.16],[800,.56],[1200,.56],[1600,.96],[2000,1.36]]) {
        now=ms;
        decoder.time=media;
        frame(ms);
    }
    assert.deepEqual(seeks,[],'Buffering or a late display must never restart continuous audio');
    assert.equal(solo?index:pairs[index].reference,34);
    keys['sound-'+side].click();
    assert.equal(tracks.length,1,'Selecting the current speaker must leave the decoder running');
    if(!solo){
        keys[side==='a'?'sound-b':'sound-a'].click();
        assert(decoder.paused);
        assert.equal(tracks.length,2);
        tracks[1].onloadedmetadata();
        assert.deepEqual(seeks,[1.36],'Switch once at the current source position');
    }
    player.stop();
    assert(tracks.every(t=>t.paused));
}
for(const side of ['a','b'])for(const solo of [false,true])drive(side,solo);
console.log('PASS matched and solo decoder stalls, dropped previews, late paint and speaker changes');

// A muted follower can report ready again before its picture clock catches up.
// Avoid a cascade of decoder flushes and re-seek once a new offset is observed.
const source = fs.readFileSync(require('node:path').join(__dirname,'../../lab/videobench/bench.js'),'utf8');
const body = source.slice(source.indexOf('function sourceSession('),source.indexOf('function openSource('));
function fullSource() {
    let tick;
    const ui={setAttribute(){}};
    const session=vm.runInNewContext(body+'\nsourceSession',{
        levels:{source:()=>({listen(){},read(){}})},desk:{sourceTime(){}},sides:['a','b'],desktop:false,document:{hidden:false},performance:{now:()=>0},counter:()=>'',
        display(){},show(){},stepLabels(){},$:()=>ui,playbackFrame:fn=>{tick=fn;return ()=>{tick=null}},
    });
    const clips=['a','b'].map((side,i)=>{
        const writes=[],video={readyState:4,muted:true,paused:true,seeking:false,ended:false,
            playbackRate:1,volume:1,async play(){this.paused=false},pause(){this.paused=true}};
        return {side,start:i*2,length:6,writes,raw:video,
            video:new Proxy(video,{set(v,k,x){writes.push([k,x]);v[k]=x;return true}})};
    });
    const [a,b]=clips;
    const t=session(clips);
    t.listen('a',.5);
    t.play(1,()=>true);
    a.writes.length=b.writes.length=0;
    const step=(ms,time,skew)=>{
        a.raw.currentTime=time;
        b.raw.currentTime=b.start+time-skew;
        tick(ms);
    };
    for(const ms of [300,550,800,1050])step(ms,ms/1000,.28);
    const seeks=c=>c.writes.filter(([k])=>k==='currentTime').map(([,v])=>v);
    assert.deepEqual(seeks(a),[]);
    assert.deepEqual(seeks(b),[2.3],'Retrying a stuck follower must have a cooldown');
    step(1300,1.30,.28);
    assert.equal(seeks(b).length,2,'Retry persistent skew after one second');
    step(1550,1.55,0);
    step(1800,1.80,.5);
    assert.equal(seeks(b).length,3,'A fresh jump after recovery must still seek');
    a.writes.length=b.writes.length=0;
    t.listen('a',.5);
    t.speed(1);
    assert.deepEqual([...a.writes,...b.writes],[],'Avoid redundant audio and rate writes');
    t.listen('b',.5);
    assert(a.raw.muted && !b.raw.muted);
    step(2100,2.1,-.38);
    assert.equal(seeks(a).length,1);
    assert.equal(seeks(b).length,0,'The new speaker must never be corrected');
    a.writes.length=b.writes.length=0;
    step(6000,6,0);
    for(const c of clips)assert.deepEqual(seeks(c),[c.start],'Only seek once at loop boundary');
    t.pause();
}
fullSource();
console.log('PASS muted-follower cooldown, fresh edit, speaker handoff, rate and single loop seek');
