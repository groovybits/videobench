// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/record-feedback.mjs. Exercise REC readouts without a browser.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import fixture from './ui/encode-receipt.cjs';

const code=readFileSync(process.argv[2] || new URL('../lab/videobench/bench.js',import.meta.url),'utf8');
function load(name,end,context) {
    const i=code.indexOf('function '+name+'('), j=code.indexOf(end,i);
    assert(i>=0 && j>i);
    return runInNewContext('('+code.slice(i,j)+')',context);
}
for (const source of ['A','B']) for (const target of ['A','B']) {
    const read=load('nativeReadback','function outputCheck',{originDeck:()=>source,destination:()=>target});
    for (const interval of ['0 s to end, source clock','3 s for 10 s, 25 fps']) {
        const receipt=fixture();
        receipt.rows[5].requested='A '+interval;
        const rows=read(receipt);
        assert.equal(rows[5].requested,source+' '+interval);
        assert.equal(rows[5].observed,receipt.rows[5].observed);
        assert.equal(rows[5].status,'warning');
        assert.equal(receipt.rows[5].requested,'A '+interval);
    }
    assert.equal(read(fixture())[5].requested,'Source');
    assert.throws(()=>read({}),new RegExp(target+' is unchanged'));
}
console.log('PASS native timing names the source deck on all four routes and retains the original receipt');

const meter=load('encoderMeter','// BEGIN DELIVERY ARGS',{performance,setInterval,clearInterval});
let bar;
function node(tag) {
    const el={append(){},setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
        getAttribute(k){return this[k]==null?null:String(this[k]);}};
    if(tag==='progress')bar=el;
    return el;
}
const status={},progress=meter(status,node,()=>'A');
try {
    progress.begin();
    assert.equal(bar['aria-valuetext'],'Reading the original');
    progress.show('encoding','',0.5);
    assert.equal(bar['aria-valuetext'],'50% · Encoding video');
    progress.show('checking','',0.5);
    assert.equal(bar['aria-valuetext'],'50% · Checking the movie');
    progress.show('loading');
    assert.equal(bar['aria-valuetext'],'50% · Loading deck A');
    progress.show('stopping');
    assert.equal(bar['aria-valuetext'],'50% · Stopping encoder');
    assert.equal(bar.value,50);
} finally {progress.reset();}
assert.equal(bar.getAttribute('aria-valuetext'),null);
console.log('PASS accessible progress follows the stage while the percentage stays fixed');
