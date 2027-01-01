// SPDX-License-Identifier: LGPL-2.1-or-later
// Run the player's actual capability selection without starting a WebView.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const source=readFileSync(join(__dirname,'../../../lab/videobench/bench.js'),'utf8');
const start=source.indexOf('function bundledTrial(');
const gate=source.slice(start,source.indexOf('function mountBroadcastEncoder(',start))+
    source.slice(source.indexOf('    const localTS=',start),source.indexOf('    // Terminal recipes',start))+
    'localHlsEnabled';
function enabled(overrides={},mode='apple-trial',writer=true) {
    return runInNewContext(gate,{
        desktop:false,window:{},appleAvailable:true,videoBenchHLSZip:true,isSecureContext:true,
        Worker:class {},crypto:{subtle:{}},VideoEncoder:{isConfigSupported(){}},
        VideoFrame:class {},File,URL,meter:{prepareDelivery(){}},
        document:{querySelector(selector) {
            return selector.includes('videobench-transport')?writer:selector.includes('content="'+mode+'"');
        }},...overrides
    });
}
assert.equal(enabled(),true);
for (const key of ['videoBenchHLSZip','Worker','crypto','VideoEncoder','VideoFrame','File','URL','meter','isSecureContext'])
    assert.equal(enabled({[key]:undefined}),false,key);
assert.equal(enabled({},'apple-trial',false),false);
assert.equal(enabled({},'trial'),false);
assert.equal(enabled({appleAvailable:false}),false);
assert.equal(enabled({appleAvailable:false,videoBenchHLSZip:false},'trial'),true);
console.log('PASS Apple HLS prerequisites and separate web opt-in');
