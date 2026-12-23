// Use the physical-device kit in a desktop browser. No device result is implied.
// The optional fixture reader runs on generated files only.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const run = require('./browser.cjs');
const direct = Boolean(process.env.VIDEOBENCH_FIXTURE_CLOCK);

// Inspect the same pixels handed to the matcher, after its decisions.
// The source uses 11 cells of 24 x 28 pixels along the top of a 270 x 480 image.
function observe(sequences) {
  window.retained = sequences.map(seq=>seq.map(({timeUs,image:{width,height,data}})=>{
    let id = 0;
    const y = Math.floor(height*14/480);
    for (let bit=0;bit<11;bit++) {
      const x = Math.floor(width*(12+bit*24)/270);
      if (data[4*(y*width+x)]>128) id |= 1<<bit;
    }
    return [timeUs,id];
  }));
}

run(async ({p,fixture,click,done,text,requests})=>{
  const kit = fixture('phone-clock');
  execFileSync('sh',[join(__dirname,'phone-fixtures.sh'),kit],{stdio:'inherit'});
  const rows = file=>readFileSync(file,'utf8').trimEnd().split(/\r?\n/).slice(1).map(s=>s.split(',').map(Number));
  const map = name=>rows(join(kit,'expected-'+name+'.csv'));
  const full = map('B'), cut = map('cut');
  assert.equal(full.length,240);
  assert.equal(cut.length,228);
  const errors = [], reports = [];
  if (direct) {
    await require('./fixture-reader.cjs')(p,p.url(),observe);
    p.on('console',entry=>{if(entry.text().startsWith('clock-direct ')) reports.push(entry.text());});
  } else {
    const js = readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
    const anchor = 'const data = {...summarize(sequences, pairs),reason,starts,metadata};';
    assert.equal(js.split(anchor).length,2);
    await p.route(new URL('bench.js',p.url()).href+'?*',r=>r.fulfill({
      contentType:'text/javascript',body:js.replace(anchor,()=>anchor+'\n('+observe.toString()+')(sequences);')
    }));
  }
  await p.reload();
  await done();
  for(const [name,expected] of [['B',full],['cut',cut],['other',[]]]) {
    if(await p.isEnabled('#clear')) await click('clear');
    await p.evaluate(()=>{window.retained=null;});
    reports.length=0;
    for(const [deck,clip,start] of [['a','A','18.500'],['b',name,name==='B'?'19.501':'0']]) {
      // Same media bytes with the two test-only adapter filenames.
      await p.setInputFiles('#'+deck,{name:'drift-'+deck+'.mp4',mimeType:'video/mp4',
        buffer:readFileSync(join(kit,clip+'.mp4'))});
      await p.fill('#start-'+deck,start);
    }
    await p.fill('#span','4');
    await click('compare');
    await done();
    const seq = await p.evaluate(()=>window.retained);
    if(!seq) {
      errors.push([name,await text('status')]);
      continue;
    }
    const count = Number(await text('count'));
    const checks = seq.map((deck,i)=>{
      if(i && !expected.length) return null;
      const clock = new Map((i?expected:full).map(row=>[row[i],row[3]]));
      return {retained:deck.length,expected:clock.size,
        correct:deck.filter(([time,id])=>clock.get(time)===id).length,
        distinct:new Set(deck.map(([time])=>time)).size};
    });
    let found = [];
    if(count) {
      const [download] = await Promise.all([p.waitForEvent('download'),click('download')]);
      found = rows(await download.path());
      if(expected.length) await download.saveAs(join(kit,name+'-report.csv'));
    }
    const correct = found.filter(([i,j,a,b,offset])=>expected.some(([left,right,delta,id])=>
      left===a && right===b && offset===delta && seq[0][i-1]?.[1]===id && seq[1][j-1]?.[1]===id)).length;
    const exact = found.filter(([, ,a,b])=>expected.some(([left,right])=>left===a && right===b)).length;
    const quality = await text('quality');
    console.log(JSON.stringify({direct,name,checks,count,correct,exact,quality,reports}));
    if(direct) assert.deepEqual([...reports].sort(),['clock-direct A 240','clock-direct B '+(name==='cut'?228:240)]);
    if(count!==found.length || count!==expected.length || correct!==count ||
       new Set(found.map(r=>r[2])).size!==count ||
       checks.some(c=>c && (c.expected!==c.retained || c.distinct!==c.expected || c.correct!==c.expected)) ||
       (!expected.length && (quality!=='—' || !await p.isDisabled('#download')))) errors.push([name,'coverage']);
  }
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
  // Check the real exported columns independently, before the fixture is removed.
  const evidence=JSON.parse(execFileSync('python3',['-IB',join(__dirname,'phone-exports.py'),
      kit,join(kit,'B-report.csv'),join(kit,'cut-report.csv')],{encoding:'utf8'}));
  assert.equal(evidence.device_verified,false);
  assert.equal(evidence.sound.csv_exact,true);
  assert.equal(evidence.cut.csv_exact,true);
  console.log('PASS two desktop Report downloads, including capture flags and cut positions.');
  console.log('PASS 240 aligned, 228 after the 12-picture cut, zero unrelated. Source IDs and both clocks verified.');
},{packetWorker:direct && Boolean(process.env.VIDEOBENCH_MP4BOX)});
