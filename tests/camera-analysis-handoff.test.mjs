import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('recording handoff selects its deck and schedules the existing solo analysis',()=>{
    const source=readFileSync(new URL('../lab/videobench/bench.js',import.meta.url),'utf8');
    const preview=source.slice(source.indexOf('function previewOnLoad() {'),source.indexOf('// Native close events'));
    const start=source.indexOf('openCamera(side,validSize,file=>{');
    const end=source.indexOf('},desktop,available,recordingForCandle);',start);
    assert(start>=0 && end>start);
    const handoff=source.slice(start,end)+'},desktop,available,recordingForCandle);';
    for(const side of ['a','b']){
        const file={name:'generated.mp4',size:10}, files={a:null,b:null}, calls=[];
        let callback,timer;
        const context={side,files,sides:['a','b'],desktop:true,validSize(){},available(){},recordingForCandle(){},
            acceptedRecordings:new WeakSet(),deviceTakes:new WeakSet(),
            openCamera(_side,_valid,load){assert.equal(_side,side);callback=load},
            select(deck,list){calls.push(['select',deck,list[0]]);files[deck]=list[0]},
            queueMicrotask(fn){fn()},cancelPreviewStart(){},$:()=>({checked:true}),hasLiveInput:()=>false,
            packetOnly:{a:false,b:false},document:{querySelector:()=>null},
            setTimeout(fn){timer=fn;return 1},resumeSummaryAfterPreview(){},status(){},
            task:null,result:null,movie:null,previewTimer:undefined,run(...args){calls.push(['run',...args])}};
        vm.runInNewContext(preview+'\n'+handoff,context);
        callback(file);
        assert.deepEqual(calls,[['select',side,file]]);
        assert.equal(typeof timer,'function');timer();
        assert.deepEqual(calls[1],['run',false,true,null,true]);
        assert.equal(files[side],file);
    }
});
