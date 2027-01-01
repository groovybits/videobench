// Drive the production transport with a synthetic presentation clock and
// record every decoder seek. No speaker, real time or media files required.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname,'../../lab/videobench/scopes.js'),'utf8');
function setup(times) {
    const keys = {}, seeks = [], tracks = [];
    let time=0, step;
    const element = () => ({
        setAttribute(){},insertBefore(n){if(n.id)keys[n.id]=n},add(){},append(...nodes){for(const n of nodes)if(n.id)keys[n.id]=n},dispatchEvent(){},
        addEventListener(name,fn){this[name]=fn;if(this.id)keys[this.id]=this},
    });
    const audio = class {
        constructor(){this.readyState=4;this.time=0;tracks.push(this)}
        play(){this.paused=false;return Promise.resolve()}
        pause(){this.paused=true}
        removeAttribute(){} load(){}
        get currentTime(){return this.time}
        set currentTime(t){this.time=t;seeks.push(t)}
    };
    const transport=vm.runInNewContext(src.slice(0,src.indexOf('// Displays')) + src.slice(src.indexOf('export function transport'),src.indexOf('export async function withWebmDuration')).replaceAll('export ','')+'\ntransport',{
        document:{createElementNS:element,getElementById:element,querySelector:element,addEventListener(){}},window:element(),
        setTimeout,clearTimeout,deckSignals:()=>({preview(){}}),macHost:false,monitorSize(){},Event:class{},counter:()=>'',make:element,Option:class{},rack:()=>()=>{},
        Audio:audio,URL:{createObjectURL:()=>''},performance:{now:()=>time},
        playbackFrame:fn=>{step=fn;return ()=>{step=null}},
    });
    const samples=Array.from({length:32},(_,i)=>({timeUs:i*50000}));
    // A skips a picture index, holding the image for 100 ms. B has a
    // cadence correction of 50 ms and later a real 250 ms backward edit.
    const pairs=[[0,0],[2,1],[3,2],[4,3],[10,4],[11,5],[12,6],[13,7],[14,8],[15,9],[16,10]]
        .map(([reference,candidate])=>({reference,candidate}));
    const sequences=times ? [0,1].map(side=>times.map(row=>({timeUs:row[side]}))) : [samples,samples];
    if(times) pairs.splice(0,pairs.length,...times.map((_,i)=>({reference:i,candidate:i})));
    const player=transport({getResult:()=>({sequences,pairs}),files:{a:{},b:{}},
        seek:i=>player.draw({}, {},pairs[i],i),wipe(){}});
    player.draw({}, {},pairs[0],0);
    return {keys,seeks,tracks,
        tick(ms,seconds,seeking=false){
            time=ms;
            const track=tracks.at(-1);
            track.time=seconds;track.seeking=seeking;
            step(ms);
        }};
}
for (const side of ['a','b']){
    const {keys,seeks,tracks,tick}=setup();
    keys['sound-'+side].click(); keys.play.click(); tracks[0].onloadedmetadata();
    seeks.length=0;
    tick(100,.1);tick(150,.15);tick(215,.215);
    assert.equal(seeks.length,0,'A held picture or small cadence correction must not flush sound');
    tick(520,.52);
    if (side==='a') assert.deepEqual(seeks,[],'The reference clock already includes the gap');
    else assert.deepEqual(seeks,[.22],'A real edit cues B once including the elapsed 20 ms');
    tick(560,.56,true);tick(610,.61);
    assert.equal(seeks.length,side==='a'?0:1,'Do not chase an in-flight seek');
    keys.loop.click();
    tick(860,side==='a'?.85:.55);
    assert.equal(tracks.length,1,'Reuse the selected decoder across loops');
    assert.equal(seeks.at(-1),0);
}
console.log('PASS continuous A, cadence, real B edit, late paint residual, in-flight seek and decoder reuse');

// One short-lived timing difference would send B backwards then immediately
// forward. Require a return to the same offset on the very next pair.
function transient(lag,hold,next=0,speed=1,base=0,last=false) {
    const times=[[0,base],[125000,125000+base],[375000,375000+base-lag]];
    if(!last) times.push([375000+hold,375000+hold+base-next],[750000,750000+base-next]);
    const {keys,seeks,tracks,tick}=setup(times);
    keys['sound-b'].click();
    keys.speed.value=String(speed);keys.speed.onchange();
    keys.play.click();tracks[0].onloadedmetadata();
    seeks.length=0;
    for(const us of [125000,375000]) tick(us/1000/speed,(us+base)/1e6);
    const first=seeks.length;
    if(!last) tick((375000+hold)/1000/speed,(375000+hold+base-(first?lag:0))/1e6);
    return {first,seeks};
}
for(const speed of [1,2])for(const base of [0,150000]){
    assert.deepEqual(transient(125000,125000,0,speed,base).seeks,[],'reversible offset');
}
for(const args of [[125000,125001],[125001,125000],[125000,125000,125000],
                   [125000,125000,1000],[125000,125000,0,.5],[125000,125000,0,1,0,true]]) {
    assert.equal(transient(...args).first,1,'retain the edit cue for '+args);
}
console.log('PASS reversible offset, nonzero in-point, speed, duration, persistent shift and final edit');
