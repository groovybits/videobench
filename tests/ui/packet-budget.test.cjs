// SPDX-License-Identifier: LGPL-2.1-or-later
// Synthetic input only. Exercise the pre-index stage without a decoder or browser.
const test=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const packetBudget=require('./packet-budget.cjs');

function source() {
  const dir=mkdtempSync(join(tmpdir(),'packet-budget-'));
  try {
    const path=join(dir,'control.mp4');
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i','testsrc2=s=128x96:r=24:d=1',
      '-f','lavfi','-i','sine=duration=1','-threads:v','1','-c:v','libx264','-g','12','-bf','2',
      '-c:a','aac','-movflags','+faststart',path]);
    return readFileSync(path);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
const original=source();
test('accepts AVC with AAC while reading only metadata and headers',async()=>{
  const file=new Blob([original]);
  let count=0;
  const ok=await packetBudget({size:file.size,slice:(a,b)=>{
    assert.ok(b<=original.indexOf('mdat')+12);
    count+=b-a;
    return file.slice(a,b);
  }});
  assert.equal(ok,true);
  assert.ok(count<=original.indexOf('mdat')+64);
});
test('file limit checked before the first read',async()=>{
  await assert.rejects(packetBudget({size:256*1024*1024+1}),/index budget: file/);
});
test('truncated header',async()=>{
  await assert.rejects(packetBudget(new Blob([original.subarray(0,9)])),/index budget/);
});
for(const [label,kind,offset,value,why,second] of [
  ['sample limit','stsz',12,65537,'samples'],
  ['sound sample limit','stsz',12,65537,'samples',true],
  ['decoder size','avc1',28,0,'dimensions'],
  ['rotated input','tkhd',44,0,'orientation'],
  ['multiple edits','elst',8,2,'table size'],
  ['non-unit rate','elst',20,32768,'edit'],
  ['decode repeats','stts',12,25,'timing run'],
  ['presentation repeats','ctts',12,25,'timing run'],
  ['chunk count','stco',8,25,'table size'],
  ['outside media','stco',12,0,'chunk offset'],
  ['packet length','stsz',16,1048577,'packet size'],
  ['chunk run','stsc',16,25,'chunk run'],
  ['description change','stsd',8,2,'descriptions'],
  ['multiple roll groups','sgpd',16,2,'sample groups']
]) test(label,async()=>{
  const b=Buffer.from(original);
  const pos=b.indexOf(kind,second?b.indexOf(kind)+4:kind==='avc1'?b.indexOf('stsd'):0);
  assert.ok(pos>0 && pos<b.indexOf('mdat'),kind);
  b.writeUInt32BE(value,pos+offset);
  await assert.rejects(packetBudget(new Blob([b])),new RegExp('index budget: '+why));
});
