import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Reuse the device-free camera UI harness with no browser quota APIs.
const source=readFileSync(new URL('./camera-review-actions.test.mjs',import.meta.url),'utf8');
const start=source.indexOf('function setup('), end=source.indexOf('\ntest(',start);
const harness=source.slice(start,end)
    .replace('storage:{getDirectory(){},estimate(){}}','storage:{}')
    .replace("async showDirectoryPicker(){return {kind:'directory',name:'Generated folder',async queryPermission(){return 'granted'}}}",
        'async showDirectoryPicker(){return picker()}');

test('selected folder review works without browser quota and picker cancellation stays safe',async()=>{
    let picks=0, cancel=false, settings, report, resolveSnapshot;
    const handle={kind:'directory',name:'Synthetic',async queryPermission(){return 'granted'}};
    const context={vm,readFileSync,URL,AbortController,Uint8Array,performance,setInterval,clearInterval,assert,
        picker:async()=>{picks++;if(cancel)throw new DOMException('cancelled','AbortError');return handle},
        DOMException, testURL:new URL('../lab/videobench/scopes.js',import.meta.url)};
    vm.runInNewContext(harness.replace("new URL('../lab/videobench/scopes.js',import.meta.url)",'testURL')+'\nthis.setup=setup;',context);
    const capture=(fn,options)=>{report=fn;settings=options.storage;return {
        preview(){report({state:'preview',stream:{}})},
        record(stored){assert.equal(stored,true);report({state:'recording',stream:{}})},
        snapshot(){return new Promise(resolve=>{resolveSnapshot=resolve})},
        cancel(){},stop(){},get bytes(){return 0},get pendingMs(){return null}
    }};
    const h=context.setup(undefined,true,capture), e=h.element;
    assert.equal(e('store-label').hidden,true);
    await e('destination').onclick({isTrusted:false});assert.equal(picks,0);assert.equal(settings.directory,null);
    await e('destination').onclick({isTrusted:true});assert.equal(settings.directory,handle);
    e('review-opt').checked=true;e('preview').onclick({isTrusted:true});e('record').onclick({isTrusted:true});
    assert.equal(settings.reviewSnapshot,true);assert.equal(e('review').hidden,false);
    const first=e('review').onclick();
    resolveSnapshot(new Blob(['synthetic'],{type:'video/mp4'}));await first;
    assert.equal(h.urls.size,1);assert.equal(await [...h.urlFiles.values()][0].text(),'synthetic');
    e('return').onclick();
    const pending=e('review').onclick();e('return').onclick();
    resolveSnapshot(new Blob(['synthetic'],{type:'video/mp4'}));await pending;
    assert.equal(h.urls.size,0);assert.equal(e('video').hidden,false);
    e('cancel').onclick();h.open();cancel=true;
    await e('destination').onclick({isTrusted:true});
    assert.equal(settings.directory,null);assert.match(e('destination-note').textContent,/No writable folder selected/);
    assert.equal(e('review-opt').checked,false);e('cancel').onclick();
});
