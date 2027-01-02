import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fragmentPrefix} from '../lab/videobench/review-fragment-prefix.js';
import {createCapture} from '../lab/videobench/scopes.js';

// Exercise the shipped camera controls without launching a browser or using media.
function setup(verify=bytes=>bytes.length) {
    const elements=new Map(), urls=new Set();
    const element=id=>{
        if(!elements.has(id)) elements.set(id,{
            hidden:false, disabled:false, checked:false, textContent:'', value:'',
            options:id==='source'?[{value:'camera'}]:[],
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
        window:{addEventListener(){},removeEventListener(){}}, Worker:function(){},
        URL:{createObjectURL(){const url='blob:test-'+(++next);urls.add(url);return url},
            revokeObjectURL(url){assert(urls.delete(url),'URL revoked once')}},
        AbortController, Uint8Array, fragmentPrefix:verify, performance, setInterval, clearInterval, setTimeout, clearTimeout,
        pad:n=>String(n).padStart(2,'0'), offerRecovery:()=>()=>{},
        createCapture(fn){report=fn;let stopped=false;const calls={records:[],stops:0};captures.push(calls);return capture={
            preview(){stream.active=true;report({state:'preview',stream})},
            record(...args){calls.records.push(args);report({state:'recording',stream})},
            snapshot(){return new Promise((resolve,reject)=>pending.push({resolve,reject}))},
            stop(){if(stopped)return;stopped=true;calls.stops++;stream.active=false;report({state:'stopping'})},
            cancel(){stream.active=false}, get bytes(){return 0},get pendingMs(){return null}
        }}
    };
    const source=readFileSync(new URL('../lab/videobench/scopes.js',import.meta.url),'utf8');
    const start=source.indexOf('export function openCamera(');
    assert(start>=0);
    vm.runInNewContext(source.slice(start).replace('export function openCamera(', 'function openCamera(')+'\nthis.openCamera=openCamera;',context);
    const open=(side='a')=>context.openCamera(side,()=>true,()=>{},false,()=>true);
    const begin=()=>{element('store').checked=true;element('review-opt').checked=true;
        element('preview').onclick({isTrusted:true});element('record').onclick({isTrusted:true})};
    open();begin();
    return {element,urls,pending,stream,open,begin,captures,report:state=>report(state)};
}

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
