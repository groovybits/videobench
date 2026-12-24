// The second decoder finishes a seek later than the first after uncovering
// a macOS window. Recreate the observed residual skew without relaxing limits.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname,'../../lab/videobench/bench.js'),'utf8');
const code = source.slice(source.indexOf('function sourceSession('), source.indexOf('function openSource('));
function scenario(mac, audible, late, wait, skew) {
    let tick;
    const document={hidden:false}, ui={setAttribute(){}};
    const session=vm.runInNewContext(code+'\nsourceSession',{
        desktop:mac, document, performance:{now:()=>0}, counter:()=>'', display(){}, show(){}, stepLabels(){}, $:()=>ui,
        playbackFrame:fn=>{tick=fn;return ()=>{tick=null;};}
    });
    const clips=['a','b'].map((side,i)=>({
        start:i?3:1,length:6,side,
        video:{readyState:4,paused:false,ended:false,seeking:false,muted:side!==audible,
            play:async()=>{},pause(){}}
    }));
    const [a,b]=clips;
    const transport=session(clips);
    transport.play(1,()=>false);
    document.hidden=true;
    a.video.currentTime=1.5; b.video.currentTime=3.5;
    tick(500);
    document.hidden=false;
    tick(520);
    const lagging=audible==='b'?a:b;
    const other=lagging===a?b:a;
    lagging.video.currentTime=lagging.start+1.493-skew;
    other.video.currentTime=other.start+1.493;
    lagging.video.seeking=wait;
    tick(late?1250:mac?620:800);
    const recover=(mac&&!late)||skew>.25;
    assert(Math.abs(lagging.video.currentTime-lagging.start-(recover&&!wait?1.493:1.493-skew))<1e-6);
    // Never seek the audible decoder even if a muted master lags.
    assert.equal(other.video.currentTime,other.start+1.493);
    if (!recover && !wait) assert.equal(lagging.video.playbackRate,1.04);
    if(wait) {
        lagging.video.seeking=false;
        tick(late?1340:mac?710:900);
        assert.equal(other.video.currentTime,other.start+1.493);
        assert(Math.abs(lagging.video.currentTime-lagging.start-(recover?1.493:1.493-skew))<1e-6);
    }
    transport.pause();
    assert.equal(tick,null);
}
for(const mac of [false,true]) for(const late of [false,true]) for(const wait of [false,true])
    for(const audible of ['a','b',null]) for (const skew of [.188,.33]) scenario(mac,audible,late,wait,skew);
console.log('PASS 48 return, audible-deck, seek, browser and steady playback controls.');
