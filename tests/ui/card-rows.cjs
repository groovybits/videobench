// Independent diagnostics for the synthetic repeated-card fixture. A gap
// changes later sample ordinals, even if each picture/time pair is correct.
// Never use this to relax the full row comparison or to score real media.
const assert = require('node:assert/strict');

function classifyCards(expected, rows, captured, sources) {
  const remaining = new Map(expected.map(row=>[row[2],row]));
  assert.equal(remaining.size,expected.length);
  const counts = {exact:0, ordinalOnly:0, unexpected:0, missing:0};
  for (const row of rows) {
    const [a,b,ta,tb,dt] = row;
    const target=remaining.get(ta);
    const left=captured[0][a-1],right=captured[1][b-1];
    if (!target || !left || !right || left[1]!==ta || right[1]!==tb ||
        target[3]!==tb || target[4]!==dt || dt!==tb-ta ||
        left[0]!==sources[0][target[0]-1].id || right[0]!==sources[1][target[1]-1].id ||
        left[0]!==right[0]) {
      counts.unexpected++;
      continue;
    }
    remaining.delete(ta);
    if(a===target[0] && b===target[1]) counts.exact++;
    else counts.ordinalOnly++;
  }
  counts.missing=remaining.size;
  return counts;
}

module.exports=classifyCards;
if (require.main === module) {
  const frames=[1,2,3,4].map(id=>({id}));
  const full=frames.map(({id})=>[id,id*100]);
  const expected=full.map(([n,t])=>[n,n,t,t,0]);
  const left=[full[0],full[2],full[3]];
  const rows=[[1,1,100,100,0],[2,3,300,300,0],[3,4,400,400,0]];
  const run=rs=>classifyCards(expected,rs,[left,full],[frames,frames]);
  assert.deepEqual(run(rows),{exact:1,ordinalOnly:2,unexpected:0,missing:1});
  assert.deepEqual(run([...rows,rows[1]]),{exact:1,ordinalOnly:2,unexpected:1,missing:1});
  for(const bad of [[1,3,300,300,0],[2,2,300,200,-100],[2,3,300,300,1],[0,1,100,100,0]])
    assert.equal(run([bad]).unexpected,1);
  left[1]=[2,300];
  assert.deepEqual(run(rows),{exact:1,ordinalOnly:1,unexpected:1,missing:2});
  console.log('PASS missing picture, shifted samples, wrong time, identity, offset and duplicate pair');
}
