import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fragmentPrefix} from '../lab/videobench/review-fragment-prefix.js';
import {createCapture} from '../lab/videobench/scopes.js';

// Exercise the shipped camera controls without launching a browser or using media.
function setup(verify=bytes=>bytes.length, folder=false, realCapture=null, load=()=>{}, recovery=()=>()=>{}) {
    const elements=new Map(), urls=new Set(), urlFiles=new Map(), timers=new Map();
    let now=0, timerId=0;
    const tick=ms=>{now+=ms;for(const [id,timer] of [...timers]) if(timer.at<=now){timers.delete(id);timer.fn()}};
    const element=id=>{
        if(!elements.has(id)) elements.set(id,{
            hidden:false, disabled:false, checked:false, textContent:'', value:'',
            options:id==='source'?[{value:'camera'},{value:'environment'}]:[],
            pause(){}, load(){}, play(){return Promise.resolve()}, removeAttribute(name){delete this[name]},
            querySelector(){return {scrollTop:0}}, showModal(){this.open=true}, close(){this.open=false}
        });
        return elements.get(id);
    };
    let report, capture, next=0;
    const captures=[];
    const pending=[];
    const stream={active:true};
    const context={document:{getElementById:id=>element(id.slice(7))},
        navigator:{mediaDevices:{getUserMedia(){}},storage:{getDirectory(){},estimate(){}}},
        window:{addEventListener(){},removeEventListener(){},...(folder?{async showDirectoryPicker(){return {kind:'directory',name:'Generated folder',async queryPermission(){return 'granted'}}}}:{})}, Worker:function(){},
        URL:{createObjectURL(file){const url='blob:test-'+(++next);urls.add(url);urlFiles.set(url,file);return url},
            revokeObjectURL(url){assert(urls.delete(url),'URL revoked once');urlFiles.delete(url)}},
        AbortController, Uint8Array, MiB:1024*1024, fragmentPrefix:verify, performance, setInterval, clearInterval,
        setTimeout(fn,ms){const id=++timerId;timers.set(id,{fn,at:now+ms});return id},
        clearTimeout(id){timers.delete(id)},
        pad:n=>String(n).padStart(2,'0'), offerRecovery:recovery,
        createCapture(fn,options){report=fn;if(realCapture)return realCapture(fn,options);let stopped=false;const calls={records:[],stops:0,cancels:[]};captures.push(calls);return capture={
            preview(){stream.active=true;report({state:'preview',stream})},
            record(...args){calls.records.push(args);report({state:'recording',stream})},
            snapshot(){return new Promise((resolve,reject)=>pending.push({resolve,reject}))},
            stop(){if(stopped)return;stopped=true;calls.stops++;stream.active=false;report({state:'stopping'})},
            cancel(preserve){calls.cancels.push(preserve);stream.active=false}, get bytes(){return 0},get pendingMs(){return null}
        }}
    };
    const source=readFileSync(new URL('../lab/videobench/scopes.js',import.meta.url),'utf8');
    const start=source.indexOf('export function openCamera(');
    assert(start>=0);
    vm.runInNewContext(source.slice(start).replace('export function openCamera(', 'function openCamera(')+'\nthis.openCamera=openCamera;',context);
    const open=(side='a')=>context.openCamera(side,()=>true,load,false,()=>true);
    const begin=()=>{element('store').checked=true;element('review-opt').checked=true;
        element('preview').onclick({isTrusted:true});element('record').onclick({isTrusted:true})};
    open();if(!realCapture)begin();
    return {element,urls,urlFiles,pending,stream,open,begin,captures,tick,report:state=>report(state)};
}

test('recording counter identifies each destination and separates preview frames',async()=>{
    const h=setup(), e=h.element;
    assert.match(e('elapsed').textContent,/0 bytes confirmed · Browser storage/);
    e('cancel').onclick();h.open();
    let reads=0;e('video').getVideoPlaybackQuality=()=>reads++?{totalVideoFrames:10,droppedVideoFrames:2}:{totalVideoFrames:0,droppedVideoFrames:0};
    e('store').checked=false;e('preview').onclick({isTrusted:true});e('record').onclick({isTrusted:true});
    assert.match(e('elapsed').textContent,/0 bytes \/ 256 MiB · Short clip · 8 preview frames shown · 2 preview frames dropped · Preview counts are not written frames/);
    e('cancel').onclick();
    const f=setup(undefined,true), x=f.element;
    x('cancel').onclick();f.open();await x('destination').onclick({isTrusted:true});
    x('preview').onclick({isTrusted:true});x('record').onclick({isTrusted:true});
    assert.match(x('elapsed').textContent,/0 bytes confirmed · Folder: Generated folder/);
    x('cancel').onclick();
});

test('review controls discard late reader replies and release every review URL',async()=>{
    const h=setup(), e=h.element, blob=new Blob(['generated'],{type:'video/mp4'});
    let task=e('review').onclick();
    e('return').onclick();
    h.pending.shift().resolve(blob);await task;
    assert.equal(h.urls.size,0);assert.equal(h.stream.active,true);assert.equal(e('video').hidden,false);
    task=e('review').onclick();h.pending.shift().resolve(blob);await task;
    assert.equal(h.urls.size,1);e('return').onclick();assert.equal(h.urls.size,0);
    assert.equal(h.stream.active,true);
    task=e('review').onclick();e('stop').onclick();
    assert.equal(e('review-video').hidden,true);
    e('cancel').onclick();h.open();h.begin();
    h.pending.shift().resolve(blob);await task;
    assert.equal(h.urls.size,0);assert.equal(h.stream.active,true);
    task=e('review').onclick();e('cancel').onclick();h.open();h.begin();
    const newer=e('review').onclick();
    h.pending.shift().resolve(blob);await task;
    assert.equal(h.urls.size,0);assert.equal(h.stream.active,true);
    h.pending.shift().resolve(blob);await newer;assert.equal(h.urls.size,1);
    e('stop').onclick();assert.equal(h.urls.size,0);
    e('cancel').onclick();
});

test('review requires complete generated MP4 data and playable media while capture continues',async()=>{
    const generated=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i',
        'testsrc2=size=160x90:rate=10','-t','3','-c:v','libx264','-g','10','-pix_fmt','yuv420p',
        '-movflags','empty_moov+frag_keyframe+default_base_moof+skip_trailer','-f','mp4','pipe:1'],{maxBuffer:8*1024*1024});
    assert.equal(generated.status,0,generated.stderr?.toString());
    const bytes=generated.stdout, h=setup(fragmentPrefix), e=h.element;
    for(const data of [bytes.subarray(0,100),bytes.subarray(0,bytes.length-1)]){
        const task=e('review').onclick();h.pending.shift().resolve(new Blob([data],{type:'video/mp4'}));await task;
        assert.equal(h.urls.size,0);assert.equal(e('review-video').hidden,true);
        assert.equal(h.stream.active,true);assert.equal(e('review').hidden,false);
        assert.match(e('review-note').textContent,/not ready.*Try again/);
    }
    const task=e('review').onclick();h.pending.shift().resolve(new Blob([bytes],{type:'video/mp4'}));await task;
    assert.equal(h.urls.size,1);assert.equal(e('review-video').hidden,true);
    assert.doesNotMatch(e('review-note').textContent,/playback is muted/);
    e('review-video').oncanplay();assert.equal(e('review-video').hidden,false);
    assert.match(e('review-note').textContent,/playback is muted/);assert.equal(h.stream.active,true);
    e('return').onclick();assert.equal(h.urls.size,0);e('cancel').onclick();
});


test('stop before review can play, retry the finished take, and start on another deck',async()=>{
    const h=setup(), e=h.element, blob=new Blob(['generated'],{type:'video/mp4'});
    let task=e('review').onclick();
    h.pending.shift().resolve(blob);await task;
    assert.equal(h.urls.size,1);assert.equal(e('review-video').hidden,true);
    e('stop').onclick();e('stop').onclick();
    assert.equal(h.captures[0].stops,1);assert.equal(h.urls.size,0);
    e('review-video').oncanplay();e('review-video').onerror();
    assert.equal(e('review-note').textContent,'');
    h.report({state:'ready',file:blob,note:'Recording finished.'});
    assert.equal(h.urls.size,1);
    e('video').onerror();
    assert.match(e('note').textContent,/Preview unavailable/);
    e('retry').onclick();
    assert.equal(h.urls.size,1);
    assert.match(e('note').textContent,/Checking your recording/);
    e('cancel').onclick();assert.equal(h.urls.size,0);

    h.open('a');h.begin();
    task=e('review').onclick();
    h.pending.shift().reject(Error('Unsupported microphone settings'));await task;
    assert.match(e('review-note').textContent,/Review unavailable. Recording continues/);
    assert.equal(h.stream.active,true);assert.equal(h.urls.size,0);
    task=e('review').onclick();
    e('stop').onclick();
    h.pending.shift().reject(Error('late snapshot failure'));await task;
    assert.equal(e('review-note').textContent,'');assert.equal(h.urls.size,0);
    assert.equal(h.captures[1].stops,1);
    e('cancel').onclick();
    h.open('b');h.begin();
    assert.equal(e('title').textContent,'Tuner · Deck B');
    assert.deepEqual(h.captures[2].records,[[true,0]]);
    assert.equal(h.stream.active,true);assert.equal(e('review-note').textContent,'');
    e('stop').onclick();e('cancel').onclick();assert.equal(h.urls.size,0);
});


test('review deadline releases pending and unplayable snapshots without stopping capture',async()=>{
    const h=setup(), e=h.element, blob=new Blob(['generated'],{type:'video/mp4'});
    let task=e('review').onclick();
    h.tick(8000);
    assert.match(e('review-note').textContent,/timed out.*Recording continues/);
    assert.equal(e('review').hidden,false);assert.equal(h.stream.active,true);
    h.pending.shift().resolve(blob);await task;assert.equal(h.urls.size,0);
    task=e('review').onclick();h.pending.shift().resolve(blob);await task;
    h.tick(8000);assert.equal(h.urls.size,0);assert.equal(e('video').hidden,false);
    assert.equal(h.captures[0].stops,0);assert.match(e('review-note').textContent,/timed out/);
    task=e('review').onclick();h.pending.shift().resolve(blob);await task;
    e('review-video').oncanplay();h.tick(8000);
    assert.equal(e('review-video').hidden,false);assert.equal(h.urls.size,1);
    e('return').onclick();assert.equal(h.urls.size,0);e('stop').onclick();e('cancel').onclick();
});

test('capture stops the recorder once and retains its final data',async()=>{
    const track=Object.assign(new EventTarget(),{readyState:'live',stop(){this.readyState='ended'}});
    const stream=Object.assign(new EventTarget(),{getTracks:()=>[track],getVideoTracks:()=>[track],getAudioTracks:()=>[]});
    let recorder;
    class Recorder {
        static isTypeSupported(type){return type==='video/mp4'}
        constructor(){recorder=this;this.state='inactive';this.mimeType='video/mp4';this.stops=0}
        start(){this.state='recording'}
        stop(){this.stops++;this.state='inactive'}
    }
    const reports=[], devices=Object.assign(new EventTarget(),{getUserMedia:async()=>stream});
    const capture=createCapture(report=>reports.push(report),{Recorder,devices});
    await capture.preview('camera',false);capture.record();
    recorder.ondataavailable({data:new Blob(['generated start'])});
    capture.stop();capture.stop();
    assert.equal(recorder.stops,1);
    recorder.ondataavailable({data:new Blob([' and final'])});recorder.onstop();
    assert.equal(reports.at(-1).state,'ready');
    assert.equal(await reports.at(-1).file.text(),'generated start and final');
});

test('requested microphone missing during review-enabled setup preserves the selected take',async()=>{
    let stopped=0, recorderCreated=0, selected='previous generated take';
    const track=Object.assign(new EventTarget(),{readyState:'live',stop(){stopped++;this.readyState='ended'}});
    const stream=Object.assign(new EventTarget(),{getTracks:()=>[track],getVideoTracks:()=>[track],getAudioTracks:()=>[]});
    const requests=[];
    const devices=Object.assign(new EventTarget(),{async getUserMedia(constraints){requests.push(constraints);return stream}});
    class Recorder {static isTypeSupported(){return true} constructor(){recorderCreated++}}
    const h=setup(undefined,false,(report,options)=>createCapture(report,{...options,devices,Recorder}),file=>{selected=file}), e=h.element;
    e('source').value='environment';e('source').onchange();
    e('audio').checked=true;e('audio').onchange();
    e('store').checked=true;e('store').onchange();e('review-opt').checked=true;
    e('preview').onclick({isTrusted:true});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(requests.length,1);assert.equal(requests[0].audio,true);
    assert.equal(requests[0].video.facingMode.exact,'environment');
    assert.equal(e('source').value,'environment');
    assert.equal(e('record').hidden,true);assert.equal(e('video').hidden,true);
    assert.match(e('note').textContent,/microphone/i);
    assert.equal(stopped,1);assert.equal(recorderCreated,0);
    assert.equal(selected,'previous generated take');
    e('cancel').onclick();

    const picture=Object.assign(new EventTarget(),{readyState:'live',stop(){this.readyState='ended'}});
    const mic=Object.assign(new EventTarget(),{readyState:'live',stop(){this.readyState='ended'}});
    const withSound=Object.assign(new EventTarget(),{getTracks:()=>[picture,mic],getVideoTracks:()=>[picture],getAudioTracks:()=>[mic]});
    const soundDevices=Object.assign(new EventTarget(),{async getUserMedia(){return withSound}});
    class UnsupportedMP4 {static isTypeSupported(type){return type.startsWith('video/mp4')} constructor(){throw Error('unsupported sound')}}
    const retry=setup(undefined,false,(report,options)=>createCapture(report,{...options,devices:soundDevices,Recorder:UnsupportedMP4}),file=>{selected=file});
    const x=retry.element;
    x('source').value='environment';x('source').onchange();x('audio').checked=true;x('audio').onchange();
    x('store').checked=true;x('store').onchange();x('review-opt').checked=true;
    x('preview').onclick({isTrusted:true});await new Promise(resolve=>setImmediate(resolve));
    assert.match(x('note').textContent,/Sound included/);x('video').onloadeddata();
    x('record').onclick({isTrusted:true});
    assert.match(x('note').textContent,/Could not start/);
    assert.equal(x('source').value,'environment');assert.equal(x('video').hidden,true);
    assert.equal(x('record').hidden,true);assert.equal(x('review').hidden,true);
    assert.equal(picture.readyState,'ended');assert.equal(mic.readyState,'ended');
    assert.equal(selected,'previous generated take');x('cancel').onclick();
});


test('dismissing a finished B recording preserves the prior selection and saved take',async()=>{
    const previous=Object.assign(new Blob(['previous generated take'],{type:'video/mp4'}),{name:'previous.mp4'});
    const final=Object.assign(new Blob(['final generated take'],{type:'video/mp4'}),{name:'final.mp4'});
    let selected=previous, discarded=0;
    const h=setup(undefined,false,null,file=>{selected=file}), e=h.element;
    e('cancel').onclick();h.open('b');h.begin();e('stop').onclick();
    h.report({state:'ready',file:final,abandon:()=>{discarded++},note:'Recording finished.'});
    assert.equal(h.urlFiles.get(e('save').href),final);
    assert.equal(e('save').download,final.name);
    assert.equal(selected,previous);
    e('picker').oncancel({preventDefault(){}});
    assert.equal(selected,previous);assert.equal(discarded,0);
    assert.equal(h.captures.at(-1).cancels.at(-1),true);
    assert.equal(await previous.text(),'previous generated take');
    assert.equal(await final.text(),'final generated take');
    assert.equal(h.urls.size,0);
});

test('a saved take can be selected after capture permission is declined',async()=>{
    const final=Object.assign(new Blob(['generated final take'],{type:'video/mp4'}),{name:'final.mp4'});
    const devices=Object.assign(new EventTarget(),{async getUserMedia(){throw Object.assign(Error('denied'),{name:'NotAllowedError'})}});
    let reopen,selected;
    const h=setup(undefined,false,(report,options)=>createCapture(report,{...options,devices,Recorder:class {}}),
        file=>{selected=file},(_dialog,_preview,open)=>{reopen=open;return ()=>{}}), e=h.element;
    e('preview').onclick({isTrusted:true});
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(e('note').textContent,/declined or blocked/);
    reopen(final,1,'Stopped manually.');
    assert.doesNotMatch(e('note').textContent,/declined or blocked/);
    e('video').duration=2;e('video').onloadedmetadata();
    assert.equal(e('load').disabled,false);
    await e('load').onclick({isTrusted:true});
    assert.equal(selected,final);
    assert.equal(await selected.text(),'generated final take');
});

test('a new recording in the same folder reviews its own name and blob',async()=>{
    const h=setup(undefined,true), e=h.element;
    e('cancel').onclick();h.open();
    await e('destination').onclick({isTrusted:true});
    const first=new File(['generated first take'],'camera-1234567890123.mp4',{type:'video/mp4'});
    const second=new File(['generated second take'],'camera-1234567890124.mp4',{type:'video/mp4'});
    e('preview').onclick({isTrusted:true});e('record').onclick({isTrusted:true});
    h.report({state:'ready',file:first});
    const firstURL=e('save').href;
    assert.equal(e('save').download,first.name);assert.equal(h.urlFiles.get(firstURL),first);
    e('cancel').onclick();assert.equal(h.urls.size,0);
    h.open();await e('destination').onclick({isTrusted:true});
    e('preview').onclick({isTrusted:true});e('record').onclick({isTrusted:true});
    h.report({state:'ready',file:second});
    const secondURL=e('save').href;
    assert.notEqual(secondURL,firstURL);assert.equal(e('save').download,second.name);
    assert.equal(h.urlFiles.get(secondURL),second);assert.equal(await first.text(),'generated first take');
    assert.equal(await second.text(),'generated second take');
    e('cancel').onclick();assert.equal(h.urls.size,0);
});
