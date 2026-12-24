// Deterministic playback position, per-side amplitudes and missing readings.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
    const readings=await p.evaluate(async()=>{
        const {deckSignals}=await import('./scopes.js');
        const meter=deckSignals();
        const track={start:1,binFrames:10,sampleRate:1000,frames:20,
            channels:[{min:[-.125,-1],max:[.1,0]},{min:[-.5,0],max:[0,0]}]};
        const frame=(timeUs,c)=>({timeUs,image:{data:new Uint8ClampedArray([c,c,c,255])}});
        const read=()=>Array.from(document.querySelectorAll('.signal-line output'),o=>o.textContent);
        meter.preview(0,frame(1000000,255),track);
        meter.preview(1,frame(1010000,0),track);
        const first=read();
        meter.preview(0,frame(1020000,128),track);
        meter.preview(1,null,track);
        return [first,read()];
    });
    assert.deepEqual(readings,[['-6','100%','0','0%'],['—','50%','—','—']]);
    console.log('PASS tape meters, negative peaks, channel maximum, bin bounds, luma and gaps');
},'empty');
