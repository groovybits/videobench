// Drive the production transport with a synthetic presentation clock and
// record every decoder seek. No speaker, real time or media files required.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname,'../../lab/videobench/scopes.js'),'utf8');
function setup() {
    const keys = {}, seeks = [], tracks = [];
    let time=0, step;
    const element = () => ({
        setAttribute(){},add(){},append(){},dispatchEvent(){},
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
    const transport=vm.runInNewContext(src.slice(src.indexOf('export function transport')).replace('export ','')+'\ntransport',{
        document:{getElementById:element,querySelector:element,addEventListener(){}},window:element(),
        macHost:false,Event:class{},counter:()=>'',make:element,Option:class{},rack:()=>()=>{},
        Audio:audio,URL:{createObjectURL:()=>''},performance:{now:()=>time},
        playbackFrame:fn=>{step=fn;return ()=>{step=null}},
    });
    const samples=Array.from({length:32},(_,i)=>({timeUs:i*50000}));
    // A skips a picture index, holding the image for 100 ms. B has a
    // cadence correction of 50 ms and later a real 250 ms backward edit.
    const pairs=[[0,0],[2,1],[3,2],[4,3],[10,4],[11,5],[12,6],[13,7],[14,8],[15,9],[16,10]]
        .map(([reference,candidate])=>({reference,candidate}));
    const player=transport({getResult:()=>({sequences:[samples,samples],pairs}),files:{a:{},b:{}},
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
