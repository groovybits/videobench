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
  const tab=name=>p.locator('#ts-tab-'+name).click();
  await tab('iat');
  assert(await p.locator('#ts-arrivals').evaluate(el=>el.open));
  await pick('{}\n'+JSON.stringify(sample)+'\n');
  await by('report').waitFor();
  assert.match(await by('window').innerText(),/Peak 200.000 ms/);
  assert.equal(await by('buckets').locator('meter').count(),12);
  await by('slider').press('Home');
  assert.match(await by('window').innerText(),/Mean 0.500 ms/);
  await by('slider').press('End');
  assert.match(await by('window').innerText(),/No timed pair/);
  assert.doesNotMatch(await by('window').innerText(),/PID|b\/s/);
  // Same traffic as the receiver's selected_pid test. PID 32 carries
  // 184 + 176 + 0 payload bytes. The fourth packet belongs to another PID.
  const untimed={intervals:0,min_ns:null,mean_ns:null,max_ns:null};
  const measured={schema:'transport-iat/1',mode:'udp',stop:'input-limit',elapsed_ms:750,accepted:2,ts_packets:5,
    iat:{clock:'socket-receive-monotonic',intervals:1,equal_timestamps:0,min_ns:1,mean_ns:1,max_ns:1},
    timeline:{pid:32,window_ms:250,bins:[
      {...untimed,datagrams:1,ts_packets:4,rates:{mux_bps:24064,pid_bps:18048,payload_bps:11520}},
      {datagrams:1,ts_packets:1,intervals:1,min_ns:1,mean_ns:1,max_ns:1,rates:{mux_bps:6016,pid_bps:0,payload_bps:0}},
      {...untimed,datagrams:0,ts_packets:0,rates:{mux_bps:0,pid_bps:0,payload_bps:0}}]}};
  await pick(JSON.stringify(measured));
  await by('window').filter({hasText:'PID 32'}).waitFor();
  const reading=async()=>{
    const text=await by('window').textContent();
    assert.equal(await by('slider').getAttribute('aria-valuetext'),text);
    return text.replace(/(\d)[, .\u00a0\u202f](?=\d{3} b\/s)/g,'$1');
  };
  assert.match(await by('status').innerText(),/Monotonic receiver clock · 188-byte TS packets/);
  assert.match(await reading(),/^0.25–0.50 s .* · 1 TS packet · Multiplex 6016 b\/s · PID 32 packets 0 b\/s · TS payload 0 b\/s/);
  await by('slider').press('End');
  assert.match(await reading(),/No timed pair · 0 TS packets · Multiplex 0 b\/s · PID 32 packets 0 b\/s · TS payload 0 b\/s/);
  await by('slider').press('Home');
  assert.match(await reading(),/^0.00–0.25 s .* · 4 TS packets · Multiplex 24064 b\/s · PID 32 packets 18048 b\/s · TS payload 11520 b\/s/);
  for (const width of [390,320]) {
    await p.setViewportSize({width,height:844});
    assert(await p.locator('#ts-arrivals').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  const partial=structuredClone(measured);
  partial.elapsed_ms=749;
  partial.timeline.bins[2].rates=null;
  await by('clear').click();
  await pick(JSON.stringify(partial));
  await by('report').waitFor();
  await by('slider').press('End');
  assert.match(await reading(),/PID 32 · Rates unavailable \(partial window\)$/);
  assert.doesNotMatch(await reading(),/b\/s/);
  const unticked=structuredClone(measured);
  delete unticked.iat.clock;
  await pick(JSON.stringify(unticked));
  await p.getByText(/Cannot read this report/).waitFor();
  assert.equal(await by('window').textContent(),'');
  await pick(JSON.stringify(measured));
  await by('window').filter({hasText:'PID 32'}).waitFor();
  const invalid=structuredClone(measured);
  invalid.timeline.bins[0].rates.payload_bps=18048; // Even four-byte TS headers must be excluded.
  await pick(JSON.stringify(invalid));
  await p.getByText(/Cannot read this report/).waitFor();
  assert.equal(await by('slider').getAttribute('aria-valuetext'),null);
  assert.equal(await by('window').textContent(),'');
  console.log('PASS timed PID packet and payload rates, silent and partial windows, invalid payload and reset');
  // Same length, same packet count, different recording. Only the original
  // bytes link. An empty trailing window never acquires a packet.
  const packets=Buffer.alloc(28*188,255);
  for(let i=0;i<28;i++)packets.set([0x47,1,0,16+((i+(i>=24?2:0))%16)],i*188);
  const other=Buffer.from(packets);other[20]^=1;
  const exact={...structuredClone(sample),sample_bytes:packets.length,
      sample_sha256:require('node:crypto').createHash('sha256').update(packets).digest('hex')};
  const scan=async (bytes,side='a')=>{
    await tab('overview');
    await p.locator('#ts-scan-'+side).setInputFiles({name:'same.ts',mimeType:'video/mp2t',buffer:bytes});
    await p.locator('#ts-readings').waitFor();
    await tab('iat');
  };
  await pick(JSON.stringify(exact));
  await scan(other);
  assert.match(await by('binding').innerText(),/Independent/);
  await scan(packets);
  await p.getByText(/Recording verified · Deck A/).waitFor();
  await tab('pids');
  await p.locator('#ts-section').press('Home');
  assert.equal(await by('slider').inputValue(),'0');
  await p.click('#tab-report');
  await p.locator('#report-mux-a button').click();
  assert.match(await p.locator('#ts-finding').innerText(),/packet 24 .*Receiver 0.25–0.50 s · peak IAT 200.000 ms/);
  assert.equal(await by('slider').inputValue(),'1');
  await tab('iat');
  await by('clear').click();
  assert(await p.locator('#ts-finding').isHidden());
  await pick(JSON.stringify(exact));
  await p.getByText(/Recording verified · Deck A/).waitFor();
  assert.equal(await by('slider').inputValue(),'1');
  await scan(other);
  assert.match(await by('binding').innerText(),/Independent/);
  for (const invalid of [{stop:'progress'},{sample_bytes:188},{sample_sha256:'fake'}]) {
    await pick(JSON.stringify({...exact,...invalid}));
    await p.getByText(/Cannot read this report/).waitFor();
  }
  console.log('PASS bind receiver windows in either order, reject partial and same-size mismatches, follow CC fault');
  sample.iat.histogram.counts[1]=17;
  await pick(JSON.stringify(sample));
  await by('report').waitFor({state:'hidden'});
  await p.getByText(/Cannot read this report/).waitFor();
  delete sample.iat.histogram;
  await pick(JSON.stringify(sample));await by('report').waitFor();
  assert.match(await by('buckets').innerText(),/timeline only/);
  await by('clear').click();assert(await by('report').isHidden());
  console.log('PASS independent IAT timeline, peak selection, blank windows, histogram totals, older reports, reset');

  // Identical packet bytes at two receivers do not imply identical timing.
  const second=structuredClone(exact);
  Object.assign(second.iat,{mean_ns:42000000,max_ns:125000000});
  Object.assign(second.timeline.bins[1],{min_ns:125000000,mean_ns:125000000,max_ns:125000000});
  const pair=(a,b)=>p.evaluate(detail=>window.dispatchEvent(new CustomEvent('studio-arrival-pair',{detail})),{a,b});
  const a=JSON.stringify(exact), b=JSON.stringify(second);
  await pair(a,b);
  assert(await by('report').isHidden(),'Wrong hash on A and no recording on B');
  await scan(packets,'b');
  await by('binding').filter({hasText:'Deck B'}).waitFor();
  assert(await by('side').isHidden());
  assert.match(await by('metrics').innerText(),/Peak 125.000 ms/);
  await scan(packets);
  await by('side').waitFor();
  assert.match(await p.locator('#report-mux-a').textContent(),/Peak IAT 200.00 ms/);
  assert.match(await p.locator('#report-mux-b').textContent(),/Peak IAT 125.00 ms/);
  await by('side').selectOption('b');
  assert.match(await by('metrics').innerText(),/Peak 125.000 ms/);
  await tab('overview');
  await p.click('#ts-side-a');
  await tab('iat');
  assert.equal(await by('side').inputValue(),'a');
  assert.match(await by('metrics').innerText(),/Peak 200.000 ms/);
  await pair('',b);
  assert(await by('side').isHidden());
  assert.doesNotMatch(await p.locator('#report-mux-a').textContent(),/Peak IAT/);
  assert.match(await by('status').innerText(),/Deck B/);
  await pair(a,'bad JSON');
  assert.doesNotMatch(await p.locator('#report-mux-b').textContent(),/Peak IAT/);
  assert.match(await by('status').innerText(),/Deck A/);
  await scan(other);
  assert(await by('report').isHidden());
  await pair('','');
  await scan(packets);
  assert(await by('report').isHidden());
  console.log('PASS separate receiver clocks for identical TS packets, side selection, missing timing, reload and clear');
});
