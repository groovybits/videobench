// Synthetic socket timing only. No network feed or recording is needed.
const run=require('./local-player.cjs');
const assert=require('node:assert/strict');
const limits=[0,100000,250000,500000,1000000,2000000,5000000,10000000,20000000,50000000,100000000];
const sample={schema:'transport-iat/1',mode:'udp',stop:'deadline',accepted:4,ts_packets:28,
  iat:{clock:'socket-receive-monotonic',intervals:3,equal_timestamps:1,min_ns:0,mean_ns:201000000/3,max_ns:200000000,
       histogram:{upper_ns:limits,counts:[1,0,0,0,1,0,0,0,0,0,0,1]}},
  timeline:{window_ms:250,bins:[
    {datagrams:3,ts_packets:21,intervals:2,min_ns:0,mean_ns:500000,max_ns:1000000},
    {datagrams:1,ts_packets:7,intervals:1,min_ns:200000000,mean_ns:200000000,max_ns:200000000},
    {datagrams:0,ts_packets:0,intervals:0,min_ns:null,mean_ns:null,max_ns:null}]}};
run(async p=>{
  const by=id=>p.locator('#ts-arrival-'+id);
  const pick=async contents=>by('file').setInputFiles({name:'example.json',mimeType:'application/json',buffer:Buffer.from(contents)});
  await p.click('#tab-ts');
  await p.click('#ts-arrivals summary');
  await pick('{}\n'+JSON.stringify(sample)+'\n');
  await by('report').waitFor();
  assert.match(await by('window').innerText(),/Peak 200.000 ms/);
  assert.equal(await by('buckets').locator('meter').count(),12);
  await by('slider').press('Home');
  assert.match(await by('window').innerText(),/Mean 0.500 ms/);
  await by('slider').press('End');
  assert.match(await by('window').innerText(),/No timed pair/);
  for (const width of [390,320]) {
    await p.setViewportSize({width,height:844});
    assert(await p.locator('#ts-arrivals').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  sample.iat.histogram.counts[1]=17;
  await pick(JSON.stringify(sample));
  await by('report').waitFor({state:'hidden'});
  await p.getByText(/Cannot read this report/).waitFor();
  delete sample.iat.histogram;
  await pick(JSON.stringify(sample));await by('report').waitFor();
  assert.match(await by('buckets').innerText(),/timeline only/);
  await by('clear').click();assert(await by('report').isHidden());
  console.log('PASS independent IAT timeline, peak selection, blank windows, histogram totals, older reports, reset');
});
