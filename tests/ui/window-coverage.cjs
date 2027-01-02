// Exercise production window scheduling independently of media capture.
// The matcher stub accepts equal picture IDs and skips a chosen ID.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const src=readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
const code=src.slice(src.indexOf('async function compareWindows('),src.indexOf('function mse('));
const {compareWindows,coverageNote}=runInNewContext(code+'\n({compareWindows,coverageNote})',{
    sides:['a','b'], MAX_FRAMES:300, check(){}, createSession:()=>({close(){}}),
    align(a,b) {
        const ids=new Map(b.map((s,i)=>[s.thumbnail,i]));
        return a.flatMap(({thumbnail:id},i)=>id===250 || !ids.has(id)
            ? [] : [{reference:i,candidate:ids.get(id)}]);
    }
});
const clip=(length,offset=0)=>Array.from({length},(_,i)=>({thumbnail:i,timeUs:i*40000+offset}));
async function check(a,b,count) {
    const sequences=[a,b], masks=sequences.map(seq=>new Uint8Array(seq.length));
    const run=coverage=>compareWindows(sequences,{a:0,b:0},null,true,coverage);
    const pairs=await run(masks);
    assert.deepEqual(pairs,await run());
    assert.equal(pairs.length,count);
    return coverageNote(structuredClone({pairs,windowCoverage:masks}));
}
(async()=>{
    assert.equal(coverageNote({pairs:[]}), ''); // Old saved report
    assert.equal(coverageNote({reason:'Independent inspection',pairs:[]}), 'No pairing attempted.');
    assert.equal(await check(clip(30),clip(30),30),'');
    // Picture 250 is inside two windows. Count its abstention just once.
    assert.equal(await check(clip(700),clip(700),699),'Preview matching only · 699 matched pairs · Samples analyzed in matching windows · A 700 · B 700. Unresolved in matching windows · A 1 · B 1. Unresolved preview samples do not establish differences in the original files.');
    // After one complete window the shorter input ends. Keep the final 20
    // separate from the 200 that entered the matcher but had no partner.
    for (const reverse of [false,true]) {
        const seq=[clip(320),clip(100)];
        const note=await check(...(reverse?seq.reverse():seq),100);
        assert.equal(note, reverse ?
            'Preview matching only · 100 matched pairs · Samples analyzed in matching windows · A 100 · B 300. Unresolved in matching windows · A 0 · B 200. Unresolved preview samples do not establish differences in the original files. Untested outside matching windows · A 0 · B 20.' :
            'Preview matching only · 100 matched pairs · Samples analyzed in matching windows · A 300 · B 100. Unresolved in matching windows · A 200 · B 0. Unresolved preview samples do not establish differences in the original files. Untested outside matching windows · A 20 · B 0.');
    }
    const disjoint=await check(clip(5),clip(5,70000000),0);
    assert.equal(disjoint,'Untested outside matching windows · A 5 · B 5.');
    console.log('PASS overlapping windows, unequal tails, disjoint clocks, unchanged pairs, old reports and inspection.');
})().catch(error=>{console.error(error); process.exitCode=1;});
