// Controlled browser writer states, using only generated measurement rows.
import assert from 'node:assert/strict';
import {browserAnswer,missingReading} from '../../lab/videobench/report-model.js';
import {measuredAnswer, reportFacts} from '../../lab/videobench/gsi-browser.js';
const testData={result:{metadata:[{duration:10,bytes:5000000},{duration:10,bytes:1875000}],sequences:[Array(100).fill({}),Array(100).fill({})],pairs:Array(75).fill({}),gaps:[{}]},quality:{count:75,referenceCount:100,candidateCount:100,means:{neg:82.4,v1:83.1,legacy:80}}};
const report=reportFacts(testData),ts='MPEG-TS A · 137 packets, 0 mux errors, 0 programs, 1 PID.';
let network=0,checks=0,created=0,destroyed=0;
globalThis.fetch=()=>{network++;throw Error('external calls disabled')};
const ask=async (expect,{request='Any advice?',data=ts,signal,guide=''}={})=>{
 const issues=[];
 const result=await browserAnswer(request,data,signal,'plain',guide,m=>issues.push(m));
 if(expect) {
  assert.equal(result,null);
  assert.equal(issues.length,1);
  assert.match(issues[0],expect);
  assert.doesNotMatch(issues[0],/138|\.mov|weather|https:/i);
 }else{
  assert.deepEqual(issues,[]);
  assert.ok(result);
 }
 return result;
};
delete globalThis.LanguageModel;
await ask(/no local writer/);
let state='available',reply='',delay=null;
globalThis.LanguageModel={
 async availability(){checks++; if(state==='setup')throw Error('secret.mov');return ['denied','exception'].includes(state)?'available':state},
 async create(){if(state==='denied')throw Error('secret.mov');created++;return {
   async prompt(){if(state==='exception')throw Error('secret.mov');return delay?delay:reply;},
   destroy(){destroyed++}
 };}
};
await ask(/private/,{request:'Discuss private.mov?'});
await ask(/private/,{guide:'Use https://dummy.invalid/'});
await ask(/shorten/,{request:'a'.repeat(161)});
await ask(/shorten/,{data:''});
await ask(/canceled/,{signal:AbortSignal.abort()});
assert.equal(checks,0);
for(const [s,pattern] of [['setup',/Could not check/],['unavailable',/unavailable/],['downloadable',/Download/],['downloading',/is downloading/],['denied',/could not start/]]){
 state=s;await ask(pattern);
}
assert.equal(created,0);
state='exception';await ask(/Writing failed/);
state='available';await ask(/no text/);
reply='The scan counted 137 packets.';
assert.equal(await ask(null,{request:'How many packets were scanned?'}),reply);
reply='The scan counted 138 packets.';
await ask(/number or unit/,{request:'How many packets were scanned?'});
reply='Inspect the packet map. Check continuity counters.';
assert.equal(await ask(null),reply);
reply='The weather looks nice today.';await ask(/verified/);
for (reply of ['1. Inspect the packet map.\n2. Check 138 packets.','2. Review audio.\n3. Inspect the packet map.','The number of programs found is 1.','The scan counted 137 programs.']) await ask(/number or unit/);
reply='1. Inspect the packet map.\n2. Check continuity counters.';
assert.equal(await ask(null),'• Inspect the packet map.\n• Check continuity counters.');
for(reply of ['A averages 1500 kb/s and B averages 4000 kb/s.','B averages 4000 kb/s.','B’s average file bitrate is 62.5% higher than A’s.','VMAF NEG averaged 75 on 82.4 pairs.','VMAF covered 25 of 100 reference frames.','B’s bitrate rose.','Today is sunny.','The weather is nice. Inspect the packet map.'])await ask(/verified/,{data:report});
reply='B’s average file bitrate is 62.5% lower than A’s.';assert.equal(await ask(null,{data:report}),reply);
reply='VMAF NEG averaged 82.4 on 75 matched pairs.';assert.equal(await ask(null,{data:report}),reply);
for(const question of ['How many reference frames were scored by VMAF?','What was the mean VMAF NEG score?']){
 const result=measuredAnswer(question,testData);
 assert.match(result,/75\/100 .*25 unscored per deck.*NEG 82\.40/);
}
for(const question of ['How efficient was the compression?', 'Which one is lighter on data?', 'Which file uses less data?']){
 assert.match(measuredAnswer(question,testData),/A averages 4000 kb\/s and B 1500 kb\/s.*62\.5% lower/);
}
assert.match(missingReading('How efficient was the compression?',ts),/unknown/);
const timer=globalThis.setTimeout;
let finish;
delay=new Promise(resolve=>finish=resolve);
globalThis.setTimeout=(cb,ms)=>{assert.equal(ms,30000);return timer(cb,20)};
// A second request must not replace the first one's timeout message.
const late=ask(/timed out/);
await new Promise(resolve=>timer(resolve,3));
delay=null;
reply='The scan counted 138 packets.';await ask(/number or unit/);
await late;
finish('The scan counted 137 packets.');
globalThis.setTimeout=timer;
await new Promise(resolve=>setImmediate(resolve));
assert.ok(created>0);assert.equal(created,destroyed);assert.equal(network,0);
console.log('PASS developer-controlled states, cancellation, simultaneous request isolation, no diagnostics leakage, typed numeric checks, measured answers.',{checks,created,destroyed,network});
