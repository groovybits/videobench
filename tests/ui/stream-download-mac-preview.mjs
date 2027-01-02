// Offline regression for the Mac bridge receipt and Stream info download.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
function functionSource(name) {
    const code=source.match(new RegExp('^(?:async )?function '+name+'\\([^]*?\\n}', 'm'))?.[0];
    assert.ok(code,name);
    return code;
}

test('Mac picker previews save only the granted original on A and B',async()=>{
    const button={}, note={}, dialog={open:true,dataset:{}}, calls=[];
    const selected={}, nativePrograms={}, localFiles={}, recordings={};
    const context={
        $:id=>({'stream-download':button,'stream-download-note':note,'format-view':dialog})[id],
        desktop:{async postMessage(message){calls.push({...message});return true;}},
        selected,nativePrograms,localFiles,recordings,files:localFiles,File,
        deckId:{a:1,b:2},fromURL:{},packetOnly:{},savedB:false,localPackages:new WeakMap(),
        savedVideoOnly:()=>false,hlsSegments:new WeakSet(),review422Originals:new WeakMap(),
        av1Deliveries:new WeakMap(),playbackProxy:()=>false,directClips:new WeakSet()
    };
    const {bindStreamDownload,rememberOriginal}=runInNewContext([
        'let downloadRevision=0;const originalSizes=new WeakMap(),originalTransports=new WeakMap();',
        ...['isTransportPreview','streamClip','selectedTransport','bindStreamDownload','rememberOriginal'].map(functionSource),
        '({bindStreamDownload,rememberOriginal})'
    ].join('\n'),context);
    for (const side of ['a','b']) {
        const file=new File(['synthetic'],'News · P92 MPEG-2 → H.264 · MP2 → AAC (TS preview).mp4',{type:'video/mp4'});
        localFiles[side]=file;
        dialog.dataset.side=side;
        const bind=async ticket=>{
            const selection=Promise.resolve(true);
            selected[side]=nativePrograms[side]=selection;
            recordings[side]={file,selection};
            if (ticket) rememberOriginal(selection,file,{originalTS:ticket,originalSize:18800});
            await bindStreamDownload({side,source:file,file,selection,ts:true,cancel:new AbortController()});
        };
        await bind();
        assert.ok(button.disabled);
        assert.match(note.textContent,/Open the original TS recording/);
        await bind(side+'-picked');
        assert.equal(button.disabled,false);
        assert.match(note.textContent,/Original TS.*All programs and tracks/);
        const stale=button.onclick;
        await stale();
        assert.match(note.textContent,/^Saved/);
        await bind(side+'-renewed');
        await stale();
        await button.onclick();
        const replaced=button.onclick;
        // Same name and size, different File and selection, with Stream info still open.
        localFiles[side]=new File(['synthetic'],file.name,{type:file.type});
        selected[side]=Promise.resolve(true);
        await replaced();
    }
    assert.deepEqual(calls,['a','b'].flatMap(side=>['picked','renewed'].map(state=>({
        op:'saveOriginalTS',side,ticket:side+'-'+state
    }))));
});

test('B take recall requests a new receipt for the saved original size',async()=>{
    const take=name=>new File(['synthetic'],name+' (TS preview).mp4',{lastModified:1000});
    const first=take('Morning'), second=take('Evening'), calls=[];
    const receipt={selected:true,transportProgram:true,originalTS:'evening-renewed',originalSize:18800};
    let answer;
    const context={
        variants:[{file:first},{file:second}],activeVariant:0,localFiles:{b:first},
        originalSizes:new WeakMap([[second,receipt.originalSize]]),transportReviews:new WeakMap(),
        task:null,quickBRecall:null,AbortController,sync(){},pickedAV1Token:()=>null,
        desktop:{async postMessage(message){calls.push({...message});return answer;}}
    };
    const restore=runInNewContext(functionSource('restoreVariant')+'\nrestoreVariant',context);
    for (const refusal of [false,true,{...receipt,originalSize:188}]) {
        answer=refusal;
        assert.equal(await restore(1),null);
    }
    answer=receipt;
    assert.equal(await restore(1),receipt);
    for (const call of calls) assert.deepEqual(call,{
        op:'select',side:'b',slot:1,previousSlot:0,name:second.name,size:second.size,
        modified:second.lastModified,originalSize:receipt.originalSize
    });
});

test('a new Mac program waits for the prior automatic analysis to release the deck',()=>{
    const first=new File(['first'],'P101 (TS preview).mp4');
    const second=new File(['second'],'P202 · MP2 → AAC (TS preview).mp4');
    const files={a:first,b:first}, installed=[];
    const task={automatic:true,controller:new AbortController()};
    const context={
        desktop:{},task,files,File,sides:['a','b'],deckId:{},selectionId:0,fromURL:{},localEncodes:new WeakMap(),
        av1Playback:new WeakMap(),review422Originals:new WeakMap(),
        $:()=>({checked:true}),cancelPreviewStart(){},clearVariants(){},reset(){},sync(){},status(){},
        previewOnLoad(){},isTransportPreview:()=>true,
        choose(side,file){installed.push(file);files[side]=file;}
    };
    const select=runInNewContext([
        'let droppedB=false;',
        ...['interruptPreview','select'].map(functionSource),
        'select'
    ].join('\n'),context);
    select('b',[second],{automatic:true});
    assert.equal(task.controller.signal.aborted,true);
    assert.equal(files.b,first);
    assert.deepEqual(installed,[]);
    context.task=null;
    task.next[0]();
    assert.equal(files.b,second);
    assert.deepEqual(installed,[second]);
});
