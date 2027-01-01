// Drive the production review transport with separate picture and decoder
// clocks. Detect even a short backward seek, restart or switch of source.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../../lab/videobench/scopes.js'), 'utf8');

function setup(side, start = 0, firstGap = 2, seek = false, opening = false) {
    const keys = {}, tracks = [], seeks = [];
    let now = 0, tick, position;
    const element = () => ({
        setAttribute(){}, insertBefore(){}, add(){}, append(){}, dispatchEvent(){},
        nextElementSibling:{textContent:''}, firstElementChild:{style:{}}, removeAttribute(){},
        querySelector:element, replaceChildren(){}, dataset:{}, classList:{remove(){}},
        addEventListener(name, fn){ this[name] = fn; if (this.id) keys[this.id] = this; }
    });
    class Decoder {
        constructor() { this.readyState = 4; this.time = 0; this.starts = 0; tracks.push(this); }
        async play(){ this.paused = false; this.starts++; }
        pause(){ this.paused = true; }
        removeAttribute(){} load(){}
        get currentTime(){ return this.time; }
        set currentTime(t){ this.time = t; seeks.push(t); }
    }
    const {reviewSteps, transport} = vm.runInNewContext(
        source.slice(0,source.indexOf('// Displays')) + source.slice(source.indexOf('export function reviewSteps'),source.indexOf('export async function withWebmDuration')).replaceAll('export ', '') +
        '\n({reviewSteps,transport})', {
            setTimeout, clearTimeout, MutationObserver:class {observe(){}},
            document: {createElementNS:element, getElementById:element, querySelector:element, addEventListener(){}},
            window:element(), macHost:false, Event:class{}, counter:()=>'', make:element,
            Option:class{}, rack:()=>()=>{}, Audio:Decoder, URL:{createObjectURL:file=>file},
            performance:{now:()=>now}, playbackFrame:fn=>{tick=fn;return ()=>{tick=null}}
        });
    // A 400 ms insertion on the opposite deck. The selected excerpt starts
    // at two seconds, with eight real pictures and 800 ms of source audio.
    const order = (a,b) => side === 'a' ? [a,b] : [b,a];
    const samples = (n,base) => Array.from({length:n},(_,i)=>({timeUs:base + i*100000}));
    const sequences = order(samples(8,2000000),samples(12,750000));
    const pairs = Array.from({length:8},(_,i)=>{
        const [reference,candidate] = order(i,i < firstGap ? i : i+4);
        return {reference,candidate};
    });
    const data = {sequences, pairs, seek, starts:{[side]:2000000},
        metadata:order({analysisDuration:.8},{analysisDuration:1.2})};
    const review = reviewSteps(data);
    function visit(i) {
        position = i;
        const {indices,pair} = review.steps[i];
        player.draw(...indices.map((n,k)=>sequences[k][n]),pairs[pair],i,pair==null);
    }
    const player = transport({getResult:()=>data, getReview:()=>review,
        files:{a:'a',b:'b'}, seek:visit, wipe(){}});
    visit(start);
    keys['sound-'+side].click();
    keys.play.click();
    assert.equal(tracks.length,1,'Play must open the selected source, even inside a picture gap');
    const track = tracks[0];
    assert.equal(track.src,side);
    if(opening)track.readyState=0;
    else track.onloadedmetadata();
    return {keys,track,tracks,seeks,step(ms,media) {
        now = ms;
        track.time = media;
        tick(ms);
        return position;
    }};
}

for (const side of ['a','b']) for (const seek of [false,true]) {
    // A slow decoder must not cause a seek past the selected picture.
    const delayed=setup(side,3,2,seek,true);
    assert.equal(delayed.step(450,0),3);
    delayed.track.readyState=4;
    delayed.track.onloadedmetadata();
    assert.deepEqual(delayed.seeks,[2.3]);
    assert.equal(delayed.step(560,2.41),4);

    // A missing speaker must not hold pictures indefinitely.
    const stalled=setup(side,0,2,seek,true);
    assert.equal(stalled.step(1900,0),0);
    assert.equal(stalled.step(2110,0),2);

    const run = setup(side,0,2,seek);
    assert.equal(run.step(210,2.21),2);
    assert.equal(run.step(510,2.51),5);
    assert.equal(run.step(610,2.61),6);
    assert.deepEqual(run.seeks,[2],'rejoining pictures must not replay the selected soundtrack');
    assert(!run.track.paused);
    assert.equal(run.track.starts,1);
    assert.equal(run.tracks.length,1);
    assert.equal(run.step(810,2.81),8);
    assert(run.track.paused,'the selected excerpt has ended');
    assert.equal(run.step(1010,2.81),10,'other pictures must still advance');

    const inside = setup(side,3,2,seek);
    assert.deepEqual(inside.seeks,[2.3],'manual cue uses preceding source PTS plus gap time');
    assert.equal(inside.step(410,2.71),7);
    assert.deepEqual(inside.seeks,[2.3],'catch-up across a gap must not restart audio');
    const leading = setup(side,0,0,seek);
    assert.deepEqual(leading.seeks,[2],'a leading gap starts at the chosen in-point');
    leading.keys.loop.click();
    leading.track.ended = leading.track.paused = true;
    assert.equal(leading.step(900,2.8),9);
    assert.equal(leading.track.starts,1,'an ended track stays ended');
    assert.equal(leading.step(1210,2.8),0);
    assert.equal(leading.tracks.length,1,'loop reuses the decoder');
    assert.deepEqual(leading.seeks,[2,2]);
    assert.equal(leading.track.starts,2);
}
console.log('PASS A/B continuous gap audio, seek and normal previews, manual cue, excerpt end and loop');
