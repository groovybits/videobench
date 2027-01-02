// Synthetic local files only. Run with node tests/ui/tape-set-store.mjs.
import assert from 'node:assert/strict';
import {packTapeSet,unpackTapeSet,saveTapeMedia,loadTapeMedia,saveProgram,originalProgramSource}
    from '../../lab/videobench/result-store.js';

const movie=data=>new File([data],'same.mp4',{type:'video/mp4',lastModified:20});
const ts=(byte,name='mux.ts')=>new File([new Uint8Array(188).fill(byte)],name,{type:'video/mp2t'});
const source=(file,id)=>({file,id,role:'source',parent:null});
const encode=(file,id,parent)=>({file,id,role:'encode',parent});
const a=movie('a'), b=movie('b'), other=movie('c'), old=movie('d');
const card={}, media={a,b,other,quality:movie('q')};
const items=[{...source(a,8),camera:true},encode(old,17,8),encode(b,19,17),encode(other,23,8)];
packTapeSet(card,media,items);
assert.deepEqual(Object.keys(media),['a','b','other','quality','v0']);
assert.equal(media.v0,old);
assert(!JSON.stringify(card).includes(a.name));
const {a:original,...incomplete}=media;
assert.throws(()=>unpackTapeSet(card,incomplete),/Missing or incomplete tape file/);
assert.equal(unpackTapeSet(card,{...incomplete,a:original})[0].file,original);
const restored=unpackTapeSet(structuredClone(card),media);
assert.deepEqual(restored,items);
restored.forEach((item,i)=>assert.equal(item.file,items[i].file));
const copy=unpackTapeSet(structuredClone(card),structuredClone(media));
assert.deepEqual(await Promise.all(copy.map(item=>item.file.text())),['a','d','b','c']);
assert.throws(()=>packTapeSet(card,media,items),/already/);
assert.equal(unpackTapeSet({}, {a}),null);
assert.equal(unpackTapeSet({}, {a,b,other}),null);
const orphan={}, lone={a:null,b};
packTapeSet(orphan,lone,[encode(b,19,null)]);
assert.deepEqual(unpackTapeSet(orphan,lone),[encode(b,19,null)]);
const both={}, same={a,b:a};
packTapeSet(both,same,[source(a,8)]);
assert.deepEqual(Object.keys(same),['a','b']);
const cloned=structuredClone(same);
assert.equal(unpackTapeSet(both,cloned)[0].file,cloned.b);

// Invalid input never leaves a partial card or extra File in the media record.
for (const changes of [{id:8},{id:0},{id:1.1},{parent:19},{parent:13},{parent:undefined},
    {role:'other'},{camera:'yes'},{file:movie('')},{file:new Blob(['bad'])},{file:b}]) {
    const blank={}, originals={a,b};
    assert.throws(()=>packTapeSet(blank,originals,[items[0],{...items[1],...changes},items[2]]));
    assert.deepEqual(blank,{});
    assert.deepEqual(originals,{a,b});
}
for (const changes of [{key:'quality'},{key:'__proto__'},{key:'v1'},{bytes:10},{url:'unused'}]) {
    const damaged=structuredClone(card);
    Object.assign(damaged.tapeSet.members[1],changes);
    assert.throws(()=>unpackTapeSet(damaged,media));
}
assert.throws(()=>unpackTapeSet({},media),/list/);
assert.throws(()=>unpackTapeSet(card,{...media,v0:null}),/incomplete/);
assert.throws(()=>unpackTapeSet(card,{...media,v1:old}),/Unlisted/);
const full=Array.from({length:64},(_,i)=>encode(movie(String(i)),i+1,i||null));
const many={}, files={};
packTapeSet(many,files,full);
assert.equal(files.v63,full.at(-1).file);
assert.deepEqual(unpackTapeSet(many,files),full);
assert.throws(()=>packTapeSet({},{},[...full,source(a,65)]),/64/);

// Two selected programs share the original multiplex. A and B can point at
// separate remuxes or the same played File, outside the picker entirely.
const mux=ts(1), played=ts(2), set={id:'local'}, decks={a:played,b:played};
const programs=[{...source(mux,2),program:1,pid:100},{...source(mux,4),program:65535,pid:8190}];
packTapeSet(set,decks,programs);
assert.deepEqual(Object.keys(decks),['a','b','v0']);
assert.deepEqual(unpackTapeSet(set,decks),programs);
for (const update of [{program:0},{pid:8191},{pid:undefined},{file:a}])
    assert.throws(()=>packTapeSet({},{},[{...programs[0],...update}]),/program/);
const selection={file:mux,program:1,pid:100};
const pick=await saveProgram({file:mux,video:played,selection,options:[selection]},played);
assert(await originalProgramSource(ts(1,'renamed.TS'),pick));
assert(!await originalProgramSource(played,pick));
assert(!await originalProgramSource(ts(1,'wrong.mp4'),pick));
assert(!await originalProgramSource(mux,{...pick,sourceBytes:376}));

// Exercise the private WebKit fallback by refusing the first media write.
// Structured clone the records just as the two IndexedDB stores would.
const stores={};
globalThis.indexedDB={open(){
    const req={result:{close(){},transaction(){
        const tx={objectStore:name=>({
            add(value) {
                if (name==='media' && value.a instanceof File) throw new DOMException('File','UnknownError');
                stores[name]=structuredClone(value);
                const write={};
                queueMicrotask(()=>{write.onsuccess?.(); if (name==='cards') tx.oncomplete();});
                return write;
            },
            get() {
                queueMicrotask(()=>tx.oncomplete());
                return {result:structuredClone(stores[name])};
            }
        }),abort(){}};
        return tx;
    }}};
    queueMicrotask(()=>req.onsuccess());
    return req;
}};
assert.equal(await saveTapeMedia(set,decks),true);
const loaded=await loadTapeMedia(set.id);
assert.equal(loaded.a,loaded.b);
const again=unpackTapeSet(stores.cards,loaded);
assert.equal(again[0].file,again[1].file);
assert.equal(again[0].file,loaded.v0);
assert(await originalProgramSource(again[0].file,pick));
stores.media.members.v64=stores.media.members.v0;
await assert.rejects(loadTapeMedia(set.id),/Unknown tape member/);
delete globalThis.indexedDB;
console.log('PASS tape set order, local file reuse, missing parents, limits, multiplex identity and inline storage');
