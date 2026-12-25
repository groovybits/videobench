import assert from 'node:assert/strict';
import {reviewSteps,paintPreview} from '../lab/videobench/scopes.js';
import {gapEvidence,askGapModel} from '../lab/videobench/experiment.js';

function picture(index) {
    const data=new Uint8ClampedArray(9*9*4);
    for(let i=0;i<data.length;i+=4)data[i+3]=255;
    return {timeUs:index*40000,image:{width:9,height:9,data}};
}
// A two-sided gap is still inspectable at the selected wipe position.
{
    const a=picture(0).image, b=picture(1).image;
    const paints=[];
    const ctx={putImageData:(image,x,y,sx,sy,width)=>paints.push([image===a?'a':'b',width??image.width])};
    for(const mode of ['a','b','wipe','delta']) {
        const view=mode==='delta'?'wipe':mode;
        assert.equal(paintPreview(ctx,a,b,mode,25,false),view);
        assert.deepEqual(paints.splice(0),view==='wipe'?[['b',9],['a',2]]:[[view,9]]);
    }
    assert.equal(paintPreview(ctx,a,null,'b',25,false),'a');
    assert.equal(paintPreview(ctx,null,b,'a',25,false),'b');
    assert.deepEqual(paints,[['a',9],['b',9]]);
}
const pair=(reference,candidate)=>({reference,candidate});
const result={sequences:[[picture(0),picture(1),picture(2)],[picture(0),picture(1)]],pairs:[pair(0,0),pair(2,1)]};
const map=reviewSteps(result);
const observe=()=>gapEvidence(result,map,1);
assert.equal(gapEvidence(result,map,0),null);
assert.match(observe().check,/still scene/);
const data=result.sequences[0][1].image.data;
for(let y=6;y<9;y++)for(let x=3;x<6;x++)data.fill(255,4*(x+y*9),4*(1+x+y*9));
const saved=structuredClone(result),ev=observe();
assert.equal(ev.rows[1][1],null);
assert.match(ev.observed,/A #2 at 0\.040000 s/);
assert.match(ev.observed,/-40\.000 ms/);
assert.match(ev.changes,/bottom center · 255\.0/);
assert.equal(ev.rows[0][2].number,3);
assert.deepEqual(result,saved);
result.skipped=[false,true];
assert.match(observe().check,/capture warnings/);
result.skipped=null;
result.sequences[1].splice(1,1,picture(1),picture(2));
result.pairs[1]=pair(2,2);
const both=gapEvidence(result,reviewSteps(result),1);
assert.match(both.observed,/B #2/);
assert.match(both.observed,/0\.000 ms/);
result.pairs.shift();
assert.match(gapEvidence(result,reviewSteps(result),1).check,/trim points/);
const controller=new AbortController();
const model={availability:async(options)=>{assert.equal(options.expectedInputs[1].type,'image');return 'available'},
    create:async()=>({prompt:async()=>'<untrusted image text>'})};
assert.match(await askGapModel({},controller.signal,model),/No usable/);
model.availability=async()=>'downloadable';
model.create=()=>assert.fail('No download');
assert.match(await askGapModel({},controller.signal,model),/No installed/);
console.log('PASS true 3 × 3 region, clocks, still, warning, both decks, edges, model output and download guards');
