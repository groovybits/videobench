// Explicit, device-local comparison results. Bump FORMAT if the matcher, report schema,
// chunk construction or decoding policy changes how a saved result should be read.
const FORMAT = 'groovy-comparison-v1';
const DATABASE = 'groovy-video-comparisons';
const STORE = 'results';
const CHUNK = 4 * 1024 * 1024;
const MAX_SAVES = 6;
export const MAX_SAVED_BYTES = 256 * 1024 * 1024;

const cancellation = signal => signal.reason ?? new DOMException('Cancelled', 'AbortError');
function check(signal) {
    if (signal?.aborted) throw cancellation(signal);
}

function readChunk(blob, signal) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        const cancel = () => reader.abort();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => reject(cancellation(signal));
        reader.onloadend = () => signal?.removeEventListener('abort', cancel);
        reader.readAsArrayBuffer(blob);
        signal?.addEventListener('abort', cancel, {once:true});
    });
}

async function digest(data, signal) {
    check(signal);
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    check(signal);
    return bytes;
}

// Fold every chunk in order with fixed-size state. Neither metadata nor a previous
// File handle is trusted as a replacement for re-reading the selected bytes.
async function identity(file, signal, read=readChunk) {
    const state = new Uint8Array(64);
    for (let start = 0; start < file.size; start += CHUNK) {
        check(signal);
        const end = Math.min(start + CHUNK, file.size);
        const data = await read(file.slice(start, end), signal);
        if (data.byteLength !== end-start) throw new Error('The selected clip changed while reading.');
        state.set(await digest(data, signal), 32);
        state.set(await digest(state, signal));
    }
    return [file.size, ...state.subarray(0, 32)];
}

export async function comparisonKey({a,b}, {starts,span,avc}, signal) {
    check(signal);
    if (!globalThis.crypto?.subtle) throw new Error('Saved results need a secure browser context.');
    if (![a,b].every(file => file instanceof File && Number.isSafeInteger(file.size) && file.size > 0) ||
        ![starts.a,starts.b].every(n => Number.isSafeInteger(n) && n >= 0) ||
        !(span === null || (Number.isFinite(span) && span > 0)) || typeof avc !== 'boolean')
        throw new TypeError('Select two local clips and valid timing settings.');
    const inputs = [FORMAT, starts.a, starts.b, span, avc,
        await identity(a, signal), await identity(b, signal)];
    const bytes = await digest(new TextEncoder().encode(JSON.stringify(inputs)), signal);
    return FORMAT + '-' + Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
}

function validKey(key) {
    return typeof key === 'string' && key.startsWith(FORMAT+'-') &&
        /^[a-f0-9]{64}$/.test(key.slice(FORMAT.length+1));
}

const validSize = bytes => Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_SAVED_BYTES;
const validAge = n => Number.isSafeInteger(n) && n >= 1 && n < Number.MAX_SAFE_INTEGER;

// The player validates its report schema. Here reject source handles and locator
// fields, and count retained buffers even if a caller underestimates their size.
function estimate(snapshot) {
    const seen = new WeakSet();
    let bytes = 0;
    function visit(value, depth) {
        if (depth > 64) throw new TypeError('Unexpected result structure.');
        if (typeof value === 'string') {
            if (/(?:\/\/|\b(?:file|blob|data):)|\.(?:mov|mp4|m4v|webm|mkv|mxf|avi|m3u8|ts)$/i.test(value))
                throw new TypeError('Saved results cannot include clip names or URLs.');
            bytes += value.length * 2;
        } else if (value && typeof value === 'object') {
            if (seen.has(value)) return;
            seen.add(value);
            const child = item => visit(item, depth+1);
            if (value instanceof ArrayBuffer) bytes += value.byteLength;
            else if (ArrayBuffer.isView(value)) child(value.buffer);
            // ImageData is serialized per image, even when several images
            // are views into the same unpacked preview buffer.
            else if (value instanceof ImageData) bytes += value.data.byteLength;
            else if (value instanceof Set) value.forEach(child);
            else if (value instanceof Map) value.forEach((v,k) => { child(k); child(v); });
            else if (Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
                // Include enumerable properties on arrays. Structured cloning
                // copies these as well as the numeric elements.
                for (const key of Object.keys(value)) {
                    if (/^(?:(?:file|source|original)?(?:name|url|path)|file|src|href)$/i.test(key) ||
                        !('value' in Object.getOwnPropertyDescriptor(value, key)))
                        throw new TypeError('Saved results cannot include source locations.');
                    if (!Array.isArray(value) || !/^\d+$/.test(key)) child(key);
                    child(value[key]);
                }
            } else throw new TypeError('Save comparison data only, without source files.');
        } else if (typeof value === 'function' || typeof value === 'symbol') {
            throw new TypeError('Unsupported saved result.');
        }
        bytes += 8;
        if (bytes > MAX_SAVED_BYTES) throw new RangeError('This comparison is too large to save.');
    }
    if (!snapshot || typeof snapshot !== 'object') throw new TypeError('Missing comparison result.');
    visit(snapshot, 0);
    return bytes;
}

const REVIEWS = 'ensomnia-queue-reviews';
// Keep observations independent of evictable preview pixels. This separate
// database leaves the existing TapeDeck media store and its version intact.
const RATINGS = 'ensomnia-tapedeck-ratings';
const DELIVERY_PRESETS = 'ensomnia-delivery-presets';
const APPEARANCE = 'ensomnia-console-appearance';
function open(create, signal, database = DATABASE) {
    check(signal);
    return new Promise((resolve, reject) => {
        if (!globalThis.indexedDB) throw new Error('Local result storage is unavailable.');
        const request = indexedDB.open(database, 1);
        let done = false, missing = false;
        function finish(db, error) {
            if (done) return db?.close();
            done = true;
            signal?.removeEventListener('abort', cancel);
            if (error) reject(error);
            else resolve(db);
        }
        const cancel = () => finish(null, cancellation(signal));
        signal?.addEventListener('abort', cancel, {once:true});
        request.onblocked = () => finish(null, new Error('Close other comparison tabs and retry.'));
        request.onupgradeneeded = () => {
            // Aborting initial creation leaves no database on a read or clear miss.
            if (done || !create) {
                missing = !create;
                request.transaction.abort();
                return;
            }
            if (database === REVIEWS || database === RATINGS || database === DELIVERY_PRESETS || database === APPEARANCE) {
                request.result.createObjectStore(STORE);
                return;
            }
            const store = request.result.createObjectStore(STORE, {keyPath:['age','key','bytes']});
            store.createIndex('byKey', 'key', {unique:true});
        };
        request.onerror = event => {
            event.preventDefault();
            finish(null, missing ? null : request.error);
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            finish(db);
        };
    });
}

async function transact(mode, signal, action, database) {
    const db = await open(mode === 'save', signal, database);
    if (!db) return null;
    try {
        check(signal);
        return await new Promise((resolve,reject) => {
            const tx = db.transaction(STORE, mode === 'load' ? 'readonly' : 'readwrite');
            let result = null, failure;
            function abort(error) {
                try { tx.abort(); failure = error; }
                catch { /* Commit already won the race. Report its actual outcome. */ }
            }
            const cancel = () => abort(cancellation(signal));
            const clean = () => signal?.removeEventListener('abort',cancel);
            signal?.addEventListener('abort',cancel,{once:true});
            tx.onabort = () => { clean(); reject(failure ?? tx.error); };
            tx.onerror = event => { failure ??= event.target.error; };
            tx.oncomplete = () => { clean(); resolve(result); };
            try {
                action(tx.objectStore(STORE), value => { result = value; }, abort);
            } catch (error) { abort(error); }
        });
    } finally {
        db.close();
    }
}

// Separate from tapes, presets and reports. A fresh player creates nothing
// until the operator chooses a finish. Unknown values use Classic Dark.
export function consoleFinishStorage(value) {
    const valid = finish => ['classic','silver','macroblock'].includes(finish);
    if (value !== undefined && !valid(value)) throw new TypeError('Unknown console finish.');
    return transact(value === undefined ? 'load' : 'save', undefined, (store, set) => {
        if (value !== undefined) {
            store.put(value, 'finish');
            return;
        }
        const request = store.get('finish');
        request.onsuccess = () => set(valid(request.result) ? request.result : null);
    }, APPEARANCE);
}

// IndexedDB counts structured-clone bytes toward a per-record limit.
// WebKit can refuse Blob writes in a private session. Keep smaller packed
// records inline and use an out-of-line Blob beyond Chromium's safe bound.
const INLINE_LIMIT=110*1024*1024;
async function packPreviews(snapshot,size,signal) {
    const r=snapshot.result;
    if (size<=INLINE_LIMIT || !Array.isArray(r?.sequences)) return {snapshot,bytes:size};
    const parts=[], byDeck=new Map();
    const sequences=r.sequences.map(seq=>{
        if (!byDeck.has(seq)) byDeck.set(seq,seq.map(({image,...sample})=>{
            parts.push(image.data);
            return {...sample,image:[image.width,image.height]};
        }));
        return byDeck.get(seq);
    });
    const raw=new Blob(parts);
    let rgba=raw;
    // A full pair can nearly fill the entire save budget. Charge compressed
    // pixels at their stored size, with the original per-result limit intact.
    if (globalThis.CompressionStream && globalThis.DecompressionStream) {
        const stream=raw.stream().pipeThrough(new CompressionStream('gzip'),{signal});
        const packed=await new Response(stream).blob();
        check(signal);
        if (packed.size<raw.size) rgba=packed;
    }
    const stored={...snapshot,result:{...r,sequences}};
    const bytes=Math.max(estimate(stored),size-raw.size)+rgba.size;
    if (!validSize(bytes)) throw new RangeError('This comparison is too large to save.');
    if (bytes<=INLINE_LIMIT) {
        rgba=await rgba.arrayBuffer();
        check(signal);
    }
    return {snapshot:stored,rgba,rawSize:raw.size,bytes};
}

async function unpackPreviews(row,signal) {
    const {snapshot,bytes,rawSize}=row;
    if (row.rgba===undefined) return estimate(snapshot)<=bytes?snapshot:null;
    const rgba=row.rgba instanceof ArrayBuffer ? new Blob([row.rgba]) : row.rgba;
    if (!(rgba instanceof Blob) || !validSize(rawSize) || !rgba.size || rgba.size>rawSize ||
        !Array.isArray(snapshot.result?.sequences) || snapshot.result.sequences.length!==2 ||
        estimate(snapshot)>bytes-rgba.size) return null;
    // Bound inflation even for damaged local records. Never decode a file
    // supplied by the operator as a cache entry.
    let stream=rgba.stream();
    if (rgba.size<rawSize) stream=stream.pipeThrough(new DecompressionStream('gzip'),{signal});
    const reader=stream.getReader(), buffer=new Uint8ClampedArray(rawSize);
    let offset=0;
    try {
        for (;;) {
            check(signal);
            const {value,done}=await reader.read();
            if (done) break;
            if (offset+value.length>rawSize) return null;
            buffer.set(value,offset);
            offset+=value.length;
        }
    } finally { await reader.cancel().catch(()=>{}); }
    if (offset!==rawSize) return null;
    offset=0;
    for (const seq of new Set(snapshot.result.sequences)) for (const item of seq) {
        const [w,h]=item.image;
        if (![w,h].every(n=>Number.isSafeInteger(n) && n>0 && n<=65536)) return null;
        const length=w*h*4;
        if (offset+length>rawSize) return null;
        item.image=new ImageData(buffer.subarray(offset,offset+length),w,h);
        offset+=length;
    }
    return offset===rawSize && estimate(snapshot)<=bytes-rgba.size+rawSize?snapshot:null;
}

export async function saveComparison(key, snapshot, bytes, signal) {
    check(signal);
    if (!validKey(key)) throw new TypeError('Invalid comparison key.');
    if (!validSize(bytes)) throw new RangeError('This comparison is too large to save.');
    const packed=await packPreviews(snapshot,Math.max(bytes,estimate(snapshot)),signal);
    try {
        return await writeComparison(key,packed,signal);
    } catch (error) {
        // Private WebKit may reject Blob storage even for large records.
        // The aborted transaction rolled back all evictions. Try the same
        // bytes inline once. Never retry cancellations or quota failures.
        if (error?.name!=='UnknownError' || !(packed.rgba instanceof Blob)) throw error;
        check(signal);
        packed.rgba=await packed.rgba.arrayBuffer();
        check(signal);
        return writeComparison(key,packed,signal);
    }
}

function writeComparison(key,packed,signal) {
    return transact('save', signal, (store, _, abort) => {
        // Only read tiny compound keys. Never materialize older previews for eviction.
        const request = store.getAllKeys();
        request.onsuccess = () => {
            try {
                check(signal);
                const size=packed.bytes;
                const keep = [];
                let total = size, age = 1;
                for (const id of request.result) {
                    if (!Array.isArray(id) || id.length !== 3) {
                        store.delete(id);
                        continue;
                    }
                    const [saved,other,weight] = id;
                    if (!validAge(saved) || !validKey(other) || !validSize(weight) || other === key) {
                        store.delete(id);
                        continue;
                    }
                    keep.push(id);
                    total += weight;
                    age = Math.max(age, saved+1);
                }
                if (!validAge(age)) throw new Error('Clear invalid saved comparisons and retry.');
                while (keep.length >= MAX_SAVES || total > MAX_SAVED_BYTES) {
                    const oldest = keep.shift();
                    store.delete(oldest);
                    total -= oldest[2];
                }
                // Deletes and replacement share this transaction. A quota failure
                // or cancellation rolls back all of them together.
                store.put({age, key, ...packed});
            } catch (error) { abort(error); }
        };
    });
}

export async function loadComparison(key, signal) {
    check(signal);
    if (!validKey(key)) throw new TypeError('Invalid comparison key.');
    const saved=await transact('load', signal, (store, set) => {
        const request = store.index('byKey').get(key);
        request.onsuccess = () => {
            const row = request.result;
            if (!row || row.key !== key || !validAge(row.age) || !validSize(row.bytes)) return;
            set(row);
        };
    });
    if(!saved)return null;
    try {return await unpackPreviews(saved,signal);}
    catch {check(signal);return null;}
}

export async function clearComparisons(signal) {
    return transact('clear', signal, store => store.clear());
}

// A separate, bounded browser library. Saving neither creates a tape nor
// evicts a comparison. Check duplicates and capacity in the same transaction.
export async function deliveryPresetStorage(action, name, draft) {
    const validName=value=>typeof value==='string' && value.length<=48 && value.trim()===value &&
        /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _()-]*$/u.test(value);
    if (action!=='list' && !validName(name)) throw new TypeError('Invalid preset name.');
    if (!['list','save','load','remove'].includes(action)) throw new TypeError('Invalid preset action.');
    if (action==='save') {
        // Store only the validated form fields. Never accept command text,
        // media, locations, or an arbitrary object alongside the plan.
        const values=draft?.values;
        if (draft?.version!==1 || typeof draft.reviewTS!=='boolean' || Object.keys(draft).length!==4 ||
            !Number.isInteger(draft.preset) || draft.preset<0 ||
            !values || Object.getPrototypeOf(values)!==Object.prototype ||
            !Object.entries(values).every(([key,value])=>/^[a-z][a-zA-Z]{0,23}$/.test(key) &&
                typeof value==='string' && /^(?:[\w-]{1,24}|\d{1,6}\.\d{1,3}|\d{1,6}\/1001)$/.test(value)))
            throw new TypeError('Invalid preset data.');
        if (estimate(draft)>8192) throw new TypeError('Invalid preset size.');
        draft={version:1,preset:draft.preset,reviewTS:draft.reviewTS,values:{...values}};
    }
    const mode=action==='save'?'save':action==='remove'?'clear':'load';
    return transact(mode,undefined,(store,set,abort)=>{
        if (action==='load') {
            const req=store.get(name);
            req.onsuccess=()=>set(req.result);
            return;
        }
        const req=store.getAllKeys(null,32);
        req.onsuccess=()=>{
            try {
                const names=req.result.filter(validName);
                if (action==='save') {
                    if (req.result.length>=32) throw new RangeError('Preset limit reached.');
                    store.add(draft,name);
                    names.push(name);
                }
                if (action==='remove') store.delete(name);
                set(names.filter(key=>action!=='remove' || key!==name).sort());
            } catch (err) {abort(err);}
        };
    },DELIVERY_PRESETS);
}

// Explicit local tape archive. Use the same database in both player windows.
// Keep metadata and media separate. Browsing should never load a whole library.
export async function tapeTransaction(mode, operation) {
    const db = await new Promise((resolve,reject)=>{
        const req = indexedDB.open('groovy-video-tapes',1);
        req.onupgradeneeded = () => {
            for (const name of ['cards','media']) req.result.createObjectStore(name);
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
    });
    try {
        return await new Promise((resolve,reject)=>{
            const tx = db.transaction(['cards','media'],mode);
            tx.onabort = () => reject(tx.error);
            let req;
            try { req = operation(tx.objectStore('cards'),tx.objectStore('media')); }
            catch (e) { tx.abort(); reject(e); return; }
            tx.oncomplete = () => resolve(req?.result);
        });
    } finally { db.close(); }
}

// A picker entry names a member of this tape only. Keep Files in the media
// record so listing cards never reads the copies or needs a file locator.
const setFormat='videobench.tape-set.v1';
const deckMembers=['a','b','other'];
const extraMembers=Array.from({length:64},(_,i)=>'v'+i);
const extraKeys=media=>Object.keys(media).filter(k=>/^v\d/.test(k));
export function packTapeSet(card,media,items) {
    if (!Array.isArray(items) || items.length>extraMembers.length)
        throw new Error('A tape can keep up to 64 source files and encodes.');
    if (Object.hasOwn(card,'tapeSet') || extraKeys(media).length)
        throw new Error('This tape already contains a file set.');
    if (!items.length) return;
    const extra={}, members=[], slots=new Map();
    let next=0;
    for (const item of items) {
        if (!(item?.file instanceof File)) throw new Error('Choose local files for this tape.');
        const {file,id,role,parent,camera,program,pid}=item;
        let key=slots.get(file) ?? deckMembers.find(k=>media[k]===file);
        if (!key) {
            key=extraMembers[next++];
            extra[key]=file;
        }
        slots.set(file,key);
        const member={key,bytes:file.size,id,role,parent};
        if (camera!==undefined) member.camera=camera;
        if (program!==undefined || pid!==undefined) Object.assign(member,{program,pid});
        members.push(member);
    }
    // Validate the whole set before changing either caller-owned record.
    const tapeSet={format:setFormat,members};
    unpackTapeSet({tapeSet},{...media,...extra});
    card.tapeSet=tapeSet;
    Object.assign(media,extra);
}

export function unpackTapeSet(card,media) {
    const extras=extraKeys(media??{});
    if (!Object.hasOwn(card,'tapeSet') && !extras.length) return null;
    const set=card.tapeSet;
    if (!tapeKeys(set,['format','members']) || set.format!==setFormat ||
        !Array.isArray(set.members) || !tapeInteger(set.members.length,1,extraMembers.length))
        throw new Error('Missing or invalid tape file list.');
    const items=[], parents=new Map(), usedExtras=new Set();
    for (const row of set.members) {
        if (!tapeKeys(row,['key','bytes','id','role','parent','camera','program','pid']) ||
            !tapeInteger(row.id,1) || parents.has(row.id) ||
            !['source','encode'].includes(row.role) ||
            !(row.parent===null || tapeInteger(row.parent,1)) ||
            ('camera' in row && row.camera!==true))
            throw new Error('Invalid tape file entry.');
        const {key,bytes,id,role,parent,camera,program,pid}=row;
        if (!deckMembers.includes(key) && !usedExtras.has(key)) {
            if (key!==extraMembers[usedExtras.size]) throw new Error('Invalid tape file slot.');
            usedExtras.add(key);
        }
        const file=media && Object.hasOwn(media,key) && media[key];
        if (!(file instanceof File) || !tapeInteger(bytes,1) || file.size!==bytes)
            throw new Error('Missing or incomplete tape file.');
        if (items.some(t=>t.file===file && t.program===program && t.pid===pid))
            throw new Error('Repeated tape file entry.');
        const item={file,id,role,parent};
        if (camera) item.camera=true;
        if ('program' in row || 'pid' in row) {
            if (!tsFile(file) || !tapeInteger(program,1,65535) || !tapeInteger(pid,1,8190))
                throw new Error('Invalid tape program or video PID.');
            Object.assign(item,{program,pid});
        }
        parents.set(id,parent);
        items.push(item);
    }
    if (extras.length!==usedExtras.size) throw new Error('Unlisted tape files.');
    // An encode can outlive its source. Removal must set its parent to
    // null explicitly. Never guess a replacement from order or filename.
    for (const {parent} of items) {
        let hops=0;
        for (let p=parent;p!==null;p=parents.get(p))
            if (!parents.has(p) || ++hops>=items.length)
                throw new Error('Missing or circular tape file parent.');
    }
    return items;
}

// Private WebKit can store bytes but refuse File objects. Keep small
// recordings in the same origin and the same transaction as their card.
// Do not retry quota or cancellation failures, or copy large tapes into RAM.
const inlineLimit=64*1024**2;
const inlineTape='videobench.tape-bytes.v1';
export async function saveTapeMedia(card,media) {
    const store=value=>tapeTransaction('readwrite',(cards,blobs)=>{
        const req=blobs.add(value,card.id);
        // A failed File write must never publish an orphan shelf entry.
        req.onsuccess=()=>cards.add(card,card.id);
    });
    try { await store(media); return; }
    catch (e) {
        if (e?.name!=='UnknownError') throw e;
    }
    const files=Object.entries(media).filter(([,file])=>file!=null);
    const copies=new Map(files.map(([,file])=>[file,null]));
    if (Array.from(copies.keys()).reduce((n,file)=>n+file.size,0)>inlineLimit)
        throw new Error('File storage unavailable',{cause:inlineTape});
    const members={};
    for (const file of copies.keys()) {
        const data=await file.arrayBuffer();
        if (data.byteLength!==file.size) throw new Error('Changed recording.');
        copies.set(file,{name:file.name,type:file.type,lastModified:file.lastModified,data});
    }
    for (const [side,file] of files) members[side]=copies.get(file);
    await store({format:inlineTape,members});
    return true;
}

export async function loadTapeMedia(id) {
    const raw=await tapeTransaction('readonly',(_,blobs)=>blobs.get(id));
    if (raw?.format!==inlineTape) return raw;
    const media={}, copies=new Map();
    let bytes=0;
    for (const [side,member] of Object.entries(raw.members)) {
        if (!deckMembers.includes(side) && !extraMembers.includes(side) &&
            !['quality','quality1','quality2'].includes(side)) throw new Error('Unknown tape member.');
        if (copies.has(member)) {
            media[side]=copies.get(member);
            continue;
        }
        const {name,type,lastModified,data}=member;
        if (!(data instanceof ArrayBuffer) || !data.byteLength ||
            (bytes+=data.byteLength)>inlineLimit || typeof name!=='string' || typeof type!=='string' ||
            !Number.isSafeInteger(lastModified)) throw new Error('Incomplete tape.');
        media[side]=new File([data],name,{type,lastModified});
        copies.set(member,media[side]);
    }
    return media;
}

// One offline pair from "tapedeck open". Treat all JSON and names as untrusted.
// The receipt binds the selected track and media to the comparison. It establishes
// internal consistency only. Authenticating the publisher requires a separate pin.
const tapeInteger=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const tapeHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const tapeKeys=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
    Object.keys(v).every(k=>keys.includes(k));
const tapeTwo=v=>Array.isArray(v)&&v.length===2;

// A selection belongs to the playback deck. The packet graph may point to
// another service. The receipt covers the selected bytes. The source may
// be retained separately as a tape member. The digest checks consistency.
const tsFile=f=>f instanceof File && /\.ts$/i.test(f.name) && tapeInteger(f.size,188,256*1024**2);
const tsTrack=t=>t && tapeInteger(t.program,1,65535) && tapeInteger(t.pid,16,8190);
const tsSame=(t,r)=>t.program===r.program && t.pid===r.pid;
const packetFields=['scope','program','pid','pcrPid','programs','sourceBytes','leadingBytes','packets','bins','video','errors','pcrMs'];
export function validPacketSnapshot(value,program) {
    const sound=value && Object.hasOwn(value,'audioPID');
    if (!value || !program || value.scope!=='original' ||
        sound!==Object.hasOwn(value,'audio') ||
        (sound && (!tapeInteger(value.audioPID,16,8190) || value.audioPID===value.pid)) ||
        Object.keys(value).length!==packetFields.length+(sound?2:0) || !packetFields.every(k=>Object.hasOwn(value,k)) ||
        !tapeInteger(value.program,1,65535) || value.program!==program.program ||
        !tapeInteger(value.pid,16,8190) || value.pid!==program.pid ||
        !(value.pcrPid===null || tapeInteger(value.pcrPid,16,8190)) ||
        !tapeInteger(value.programs,1,65535) || !tapeInteger(value.sourceBytes,188,MAX_SAVED_BYTES) ||
        value.sourceBytes!==program.sourceBytes || !tapeInteger(value.leadingBytes,0,187) ||
        value.packets!==Math.floor((value.sourceBytes-value.leadingBytes)/188)) return false;
    const {packets,bins,video,audio,errors,pcrMs}=value;
    const traces=[bins,video,errors,pcrMs];
    if (sound) traces.push(audio);
    if (!traces.every(a=>Array.isArray(a) && a.length===96 && Object.keys(a).length===96))
        return false;
    // Bin assignment is floor(packetIndex * 96 / packets). A packet can
    // flag several errors, including failures in multiple PSI sections.
    for (let i=0;i<96;i++) {
        const n=Math.ceil((i+1)*packets/96)-Math.ceil(i*packets/96);
        if (bins[i]!==n || !tapeInteger(video[i],0,n) || !tapeInteger(errors[i],0,188*n)) return false;
        if (sound && !tapeInteger(audio[i],0,n-video[i])) return false;
        const ms=pcrMs[i];
        if (ms!==null && (!n || value.pcrPid===null || (value.pcrPid===value.pid && !video[i]) ||
            (sound && value.pcrPid===value.audioPID && !audio[i]) ||
            !Number.isFinite(ms) || ms<0 || ms>=(2**33)/90)) return false;
    }
    return video.some(n=>n>0) && (!sound || audio.some(n=>n>0));
}

// Mac archives the remux, not the original multiplex. TapeDeck receipts
// replace display labels with canonical slot names after checking the files.
export function validRemuxPackets(settings,decks,review=false) {
    const {packets}=settings;
    return !settings.run && !settings.vmaf && tapeKeys(packets,['a','b']) &&
        Object.keys(packets).length>0 && Object.entries(packets).every(([side,g])=>{
            const deck=decks.find(d=>d?.side===side);
            if (deck?.ext!=='mp4' || !validPacketSnapshot(g,g)) return false;
            const pick=/\(TS copy \d+ · P(\d+)( · video only)?\)\.mp4$/.exec(deck.label);
            return pick ? Number(pick[1])===g.program && !(pick[2] && g.audioPID) : review &&
                (side==='a' ? deck.label==='master.mp4' : /^VB(?:0[1-9]|1[0-6])\.mp4$/.test(deck.label));
        });
}

export const tapeAudioFields=['listenPid','encoderAudioPid'];
export function tapeProgram(p) {
    return tapeKeys(p,['program','pid','kind','sourceBytes','sourceHash','playedBytes','playedHash',...tapeAudioFields]) &&
        tsTrack(p) && tapeInteger(p.sourceBytes,188,256*1024**2) &&
        tapeAudioFields.every(key=>!Object.hasOwn(p,key) || tapeInteger(p[key],16,8190) && p[key]!==p.pid) &&
        tapeInteger(p.playedBytes,188,256*1024**2) && tapeHash(p.sourceHash) && tapeHash(p.playedHash) &&
        (p.kind==='selected-video' && p.sourceHash!==p.playedHash || p.kind==='recording' &&
            p.sourceHash===p.playedHash && p.sourceBytes===p.playedBytes);
}
// Reuse the bounded comparison fingerprint. This is the rolling digest of
// 4 MiB chunks, not the ordinary whole-file SHA-256 used by a VMAF report.
async function programHash(file) {
    const [, ...bytes]=await identity(file,undefined,chunk=>chunk.arrayBuffer());
    return bytes.map(n=>n.toString(16).padStart(2,'0')).join('');
}
export async function originalProgramSource(file,pick) {
    if (!tsFile(file) || file.size!==pick?.sourceBytes || !tapeHash(pick.sourceHash)) return false;
    try { return await programHash(file)===pick.sourceHash; }
    catch { return false; }
}
export async function saveProgram(recording,played) {
    const {selection,file,video,archived}=recording;
    if (!tsFile(file) || !tsFile(played) || video!==played || selection?.file!==file ||
        !tsTrack(selection) || !recording.options?.some(t=>tsSame(t,selection)))
        throw Error('Choose a local TS program first.');
    const {program,pid}=selection, playedHash=await programHash(played);
    let saved;
    if (archived) {
        if (file!==played || !tapeProgram(archived) || !tsSame(archived,selection) ||
            archived.playedHash!==playedHash || archived.playedBytes!==played.size)
            throw Error('Saved program changed.');
        const {listenPid,encoderAudioPid,...receipt}=archived;
        saved=receipt;
    } else {
        saved={program,pid,kind:file===played?'recording':'selected-video',
            sourceBytes:file.size,sourceHash:file===played?playedHash:await programHash(file),
            playedBytes:played.size,playedHash};
    }
    for (const key of tapeAudioFields)
        if (Object.hasOwn(recording,key)) saved[key]=recording[key];
    if (!tapeProgram(saved)) throw Error('Invalid transport selection.');
    return saved;
}
export async function verifyPrograms(card,media,createMeter) {
    const picks=card.transport;
    if (!tapeKeys(picks,['a','b']) || !Object.keys(picks).length || !card.originalFiles ||
        'vmaf' in card || 'run' in card || media.other) return false;
    for (const side of ['a','b']) {
        const file=media[side], p=picks[side];
        if (!Object.hasOwn(picks,side)) {
            if (/\.ts$/i.test(file?.name)) return false;
            continue;
        }
        if (!tsFile(file) || !tapeProgram(p) || file.size!==p.playedBytes ||
            await programHash(file)!==p.playedHash) return false;
        // Read the saved PAT/PMT independently before replacing either deck.
        // The packet meter never needs access to the original multiplex here.
        const meter=createMeter(file.size), size=2048*188;
        for (let offset=0;offset<file.size;offset+=size)
            meter.push(new Uint8Array(await file.slice(offset,offset+size).arrayBuffer()));
        const programs=meter.finish().programs;
        const video=programs[0]?.streams.filter(t=>t.kind==='video');
        if (programs.length!==1 || programs[0].program!==p.program ||
            video.length!==1 || video[0].pid!==p.pid) return false;
    }
    return true;
}

const batchCodecs={libx264:'h264',libx265:'hevc',libsvtav1:'av1',
    h264_videotoolbox:'h264',hevc_videotoolbox:'hevc',h264_nvenc:'h264',hevc_nvenc:'hevc',
    h264_qsv:'h264',hevc_qsv:'hevc'};
function tapeVariant(v) {
    if (!tapeKeys(v,['preset','codec','pixel_format','fps','crf','bitrate_kbps','max_gop',
        'max_b_frames','width','height','audio_kbps']) ||
        !('preset' in v) || ('crf' in v)===('bitrate_kbps' in v) || ('width' in v)!==('height' in v)) return false;
    const av1=v.codec==='libsvtav1', hardware=typeof v.codec==='string' && v.codec.includes('_');
    if ((av1 || hardware) && (v.max_b_frames!==undefined || (v.width!==undefined && (v.width<64 || v.height<64)))) return false;
    if (av1 && (!['veryfast','fast','medium','slow'].includes(v.preset) ||
        !['yuv420p','yuv420p10le'].includes(v.pixel_format??'yuv420p'))) return false;
    if (hardware && (v.preset!=='default' || v.crf!==undefined ||
        ((v.pixel_format??'yuv420p')!=='yuv420p' && !(batchCodecs[v.codec]==='hevc' && v.pixel_format==='yuv420p10le')))) return false;
    return Object.entries(v).every(([field,x])=>{
        switch (field) {
            case 'preset': return hardware ? x==='default' : ['ultrafast','superfast','veryfast','faster','fast','medium','slow','slower','veryslow'].includes(x);
            case 'codec': return typeof x==='string' && Object.hasOwn(batchCodecs,x);
            case 'pixel_format': return typeof x==='string'&&/^yuv4(20|22|44)p(10le)?$/.test(x);
            case 'fps': return ['24000/1001','24','25','30000/1001','30','50','60000/1001','60'].includes(x);
            case 'crf': return tapeInteger(x,0,51);
            case 'bitrate_kbps': return tapeInteger(x,1,1000000);
            case 'max_gop': return tapeInteger(x,1,600);
            case 'max_b_frames': return tapeInteger(x,0,16);
            case 'width': return tapeInteger(x,16,3840);
            case 'height': return tapeInteger(x,16,2160);
            case 'audio_kbps': return [96,128,160,192,256,320].includes(x);
            default: return false;
        }
    });
}

function tapeTrack(t,i) {
    return tapeKeys(t,['id','bytes','sha256','codec','frames','width','height','attempts','manifest_sha256','elapsed_ms'])&&
        t.id==='VB'+String(i+1).padStart(2,'0')&&tapeInteger(t.bytes,1)&&tapeHash(t.sha256)&&
        (t.codec===undefined||['h264','hevc','av1'].includes(t.codec))&&
        (t.manifest_sha256===undefined||tapeHash(t.manifest_sha256))&&
        (t.elapsed_ms==null||tapeInteger(t.elapsed_ms))&&
        ['frames','width','height','attempts'].every(k=>t[k]===undefined||tapeInteger(t[k],1));
}

function tapeReview(r) {
    const pinned=r?.schema==='ensomnia.review.v2';
    const keys=['schema','tape_id','variant','tape_sha256','recipe','tracks','history'];
    const row=['variant','parent','pairs'];
    if (pinned) {
        keys.push('selected_review_id');
        row.push('review_id');
    }
    if (!tapeKeys(r,keys)||(!pinned&&r.schema!=='ensomnia.review.v1')||
        !tapeHash(r.tape_id)||!tapeHash(r.tape_sha256)||
        !Array.isArray(r.tracks)||r.tracks.length<1||r.tracks.length>16||!r.tracks.every(tapeTrack)||
        !r.tracks.some(t=>t.id===r.variant)||!Array.isArray(r.history)||r.history.length>64||
        !r.history.every(h=>tapeKeys(h,row)&&tapeHash(h.parent)&&(!pinned||tapeHash(h.review_id))&&
            r.tracks.some(t=>t.id===h.variant)&&tapeInteger(h.pairs,0,16000))) return false;
    if (pinned) {
        if (new Set(r.history.map(h=>h.review_id)).size!==r.history.length) return false;
        const choices=r.history.filter(h=>h.variant===r.variant);
        if (choices.length ? !choices.some(h=>h.review_id===r.selected_review_id)
            : r.selected_review_id!==null) return false;
    }
    return r.recipe===null||tapeRecipe(r.recipe,r.tracks.length);
}

export function tapeRecipe(q,count) {
    return tapeKeys(q,['schema','seconds','start_seconds','variants'])&&
        q.schema==='videobench.sweep.v1'&&Array.isArray(q.variants)&&q.variants.length<=6&&
        q.variants.length===count&&q.variants.every(tapeVariant)&&
        (q.start_seconds===undefined||tapeInteger(q.start_seconds,0,2147483647))&&
        (q.seconds==='end'||tapeInteger(q.seconds,1,2147483647));
}

// Full-file scores have their own coverage. A valid preview can have no
// matches at all. Bind scores to both originals, always in reference order.
const vmafModels={neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'};
export function tapeVmaf(v,hashes) {
    const exact=(obj,keys)=>tapeKeys(obj,keys)&&Object.keys(obj).length===keys.length;
    const pair=(a,test)=>tapeTwo(a)&&Object.keys(a).length===2&&test(a[0],0)&&test(a[1],1);
    const models=Object.keys(vmafModels);
    if (!exact(v,['schema','scope','engine','version','player','source_sha256','models','mean_milli',
        'counts','scored','target','signal','assumed709','kernel','format'])||
        v.schema!=='videobench.vmaf.v1'||v.scope!=='full-files'||
        !['videobench-web-vmaf/2','videobench-mac-vmaf/2'].includes(v.engine)||
        typeof v.version!=='string'||!/^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$/.test(v.version)||
        typeof v.player!=='string'||!/^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}(?:\+[0-9a-f]{7,40})?$/.test(v.player)||
        !pair(hashes,tapeHash)||!pair(v.source_sha256,(h,i)=>h===hashes[i])||
        !exact(v.models,models)||!exact(v.mean_milli,models)||
        !models.every(k=>v.models[k]===vmafModels[k]&&tapeInteger(v.mean_milli[k],0,100000))||
        !pair(v.counts,n=>tapeInteger(n,1,4096))||!tapeInteger(v.scored,1,Math.min(...v.counts))||
        !pair(v.target,n=>tapeInteger(n,180,1920)&&n%2===0)) return false;
    return Math.min(...v.target)<=1080&&Math.max(...v.target)>=320&&
        Math.max(...v.counts)*v.target[0]*v.target[1]<=943718400&&
        ['bt709','hlg-code-values'].includes(v.signal)&&
        pair(v.assumed709,b=>typeof b==='boolean'&&(v.signal==='bt709'||!b))&&
        (['bicubic','bilinear','lanczos'].includes(v.kernel) ||
            (v.kernel==='identity' && v.engine==='videobench-mac-vmaf/2' && v.target[0]===1920 &&
             v.target[1]===1080 && Math.max(...v.counts)<=64 && v.signal==='bt709' &&
             !v.assumed709.some(Boolean) && v.format==='yuv420p'))&&
        typeof v.format==='string'&&/^yuv(420|422|444)p(10le|12le)?$/.test(v.format);
}

// Shelf data can contain sparse arrays. Array.every would skip a missing
// row and let a later pair refer to an unchecked predecessor.
function tapeEvery(items,test) {
    for (let i=0;i<items.length;i++) if (!test(items[i],i)) return false;
    return true;
}

// The graph belongs to one full-file measurement. The first three columns
// of each row are source frame IDs and their hash distance, never preview IDs.
const graphMetrics=['neg','v1','legacy','psnr_y','psnr_cb','psnr_cr','float_ssim',
    'cambi_full_reference','cambi_source','cambi'];
const graphInputs=['integer_adm2','integer_aim','integer_vif_scale0','integer_vif_scale1',
    'integer_vif_scale2','integer_vif_scale3','integer_motion2','integer_motion3'];
function tapeGraph(graph,v) {
    if (!v || !tapeKeys(graph,['schema','columns','rows']) ||
        graph.schema!=='videobench.vmaf-graph.v1') return false;
    const {columns,rows}=graph;
    if (!Array.isArray(columns) || columns.length<graphMetrics.length ||
        columns.length>graphMetrics.length+graphInputs.length ||
        !graphMetrics.every((key,i)=>columns[i]===key) ||
        !Array.isArray(rows) || rows.length!==v.scored) return false;
    let last=-1;
    for (let i=graphMetrics.length;i<columns.length;i++) {
        const index=graphInputs.indexOf(columns[i]);
        if (index<=last) return false;
        last=index;
    }
    const sums=[0,0,0];
    for (let i=0;i<rows.length;i++) {
        const row=rows[i];
        if (!Array.isArray(row) || row.length!==3+columns.length ||
            !tapeInteger(row[0],i?rows[i-1][0]+1:0,v.counts[0]-1) ||
            !tapeInteger(row[1],i?rows[i-1][1]+1:0,v.counts[1]-1) ||
            !tapeInteger(row[2],0,64)) return false;
        for (let j=3;j<row.length;j++) {
            const value=row[j];
            if (!Number.isFinite(value) || Math.abs(value)>10000) return false;
            if (j<6) {
                if (value<0 || value>100) return false;
                sums[j-3]+=value;
            }
        }
    }
    return sums.every((sum,i)=>Math.round(sum/rows.length*1000)===v.mean_milli[columns[i]]);
}

// Store rows alongside the recordings so listing a shelf loads only summaries.
// The same transaction covers the small card, graph bytes and both originals.
async function graphHash(bytes) {
    return Array.from(await digest(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function attachTapeGraph(card,media,graph) {
    const bytes=new TextEncoder().encode(JSON.stringify(graph));
    media.quality=new File([bytes],'scores.json',{type:'application/json'});
    card.quality={bytes:bytes.length,sha256:await graphHash(bytes)};
}
export async function loadTapeGraph(ref,file) {
    if (!tapeKeys(ref,['bytes','sha256']) || !tapeInteger(ref.bytes,1,4*1024*1024) ||
        !tapeHash(ref.sha256) || !(file instanceof File) || file.size!==ref.bytes) return null;
    try {
        const bytes=await file.arrayBuffer();
        if (bytes.byteLength===ref.bytes && await graphHash(bytes)===ref.sha256)
            return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    } catch { /* Invalid or unavailable bytes. Never silently downgrade to a summary. */ }
    return null;
}

function tapeCues(s) {
    const limit=Math.floor(Number.MAX_SAFE_INTEGER/1000);
    return tapeKeys(s,['sides','startMs','lengthMs','preview','experiment','vmaf','vmaf_graph','selection','readings','ratings','audio','picture','likely'])&&
        tapeTwo(s.sides)&&s.sides[0]==='a'&&s.sides[1]==='b'&&
        tapeTwo(s.startMs)&&tapeEvery(s.startMs,n=>tapeInteger(n,0,limit))&&
        (s.lengthMs==null||tapeInteger(s.lengthMs,1,limit));
}

function tapeSettings(s,review,hashes,hasPackets=false) {
    // v1 exported only the last result. Never substitute that result when a
    // different revision was selected, even if the pair counts are identical.
    const history=review.history.filter(h=>h.variant===review.variant);
    const saved=review.schema==='ensomnia.review.v2'
        ? history.find(h=>h.review_id===review.selected_review_id) : history.at(-1);
    if (saved) return measuredTapeSettings(s,hashes,hasPackets)&&(s.preview?.pairs.length??0)===saved.pairs&&
        (!s.vmaf||review.schema==='ensomnia.review.v2');
    const q=review.recipe;
    return !hasPackets&&tapeCues(s)&&s.preview==null&&s.experiment==null&&
        !['selection','vmaf','vmaf_graph','readings','ratings','audio','picture','likely'].some(key=>key in s)&&
        (!q||(s.startMs[0]===(q.start_seconds??0)*1000&&s.startMs[1]===0&&
            (q.seconds==='end'?s.lengthMs==null:s.lengthMs===q.seconds*1000)));
}

// Preview pairs and full-file scores are separate maps. Never map a saved
// selection by ordinal between them, even when the row counts agree.
function tapeSelection(s,transport) {
    if (!('selection' in s)) return true;
    const view=s.selection;
    if (!tapeKeys(view,['previewPair','quality','gapStep','transport'])||!Object.keys(view).length) return false;
    if ('previewPair' in view && (!Array.isArray(s.preview?.pairs) ||
        !tapeInteger(view.previewPair,0,s.preview.pairs.length-1))) return false;
    if ('gapStep' in view && ('previewPair' in view || !tapeInteger(view.gapStep))) return false;
    if ('transport' in view) {
        const decks=view.transport;
        if ((!('previewPair' in view) && !('gapStep' in view)) ||
            !tapeKeys(decks,['a','b']) || !Object.keys(decks).length) return false;
        for (const [side,row] of Object.entries(decks)) {
            const receipt=transport?.[side];
            if (!tapeProgram(receipt) || !tapeKeys(row,['program','pid','picture','finding']) ||
                !tsSame(row,receipt)) return false;
            const packet=n=>tapeInteger(n,0,Math.floor(receipt.sourceBytes/188)-1);
            const {picture,finding}=row;
            if (picture!==null && (!tapeKeys(picture,['packet','pts']) || !packet(picture.packet) ||
                !tapeInteger(picture.pts,-1e12,1e12))) return false;
            if ('finding' in row && (!tapeKeys(finding,['packet','pid','resolved']) || !packet(finding.packet) ||
                !tapeInteger(finding.pid,0,8191) || typeof finding.resolved!=='boolean' ||
                (finding.resolved && finding.pid!==row.pid))) return false;
        }
    }
    if (!('quality' in view)) return true;
    const q=view.quality,g=s.vmaf_graph;
    return !!g && tapeKeys(q,['row','metric']) && tapeInteger(q.row,0,g.rows.length-1) &&
        typeof q.metric==='string' && g.columns.includes(q.metric);
}

// Store the measured interval bins and drift windows only. These are
// read-only charts for this revision, never inputs to a new measurement.
export function validTapeAudio(audio,preview) {
    if (!preview?.pairs?.length || !tapeKeys(audio,['decks','driftUs'])) return false;
    const {decks,driftUs}=audio;
    if (!tapeTwo(decks) || !decks.some(Boolean) || !tapeEvery(decks,d=>{
        if (d===null) return true;
        if (!tapeKeys(d,['sampleRate','frames','binFrames','channels']) ||
            !tapeInteger(d.sampleRate,8000,192000) || !tapeInteger(d.frames,1) || !tapeInteger(d.binFrames,1) ||
            !Array.isArray(d.channels) || !tapeInteger(d.channels.length,1,2)) return false;
        const n=Math.ceil(d.frames/d.binFrames);
        return n<=160 && tapeEvery(d.channels,c=>Array.isArray(c) && c.length===n &&
            tapeEvery(c,b=>Array.isArray(b) && b.length===3 && tapeEvery(b,Number.isFinite) &&
                b[0]>=-16 && b[0]<=b[1] && b[1]<=16 && b[2]>=0 && b[2]<=16 &&
                b[2]<=Math.max(Math.abs(b[0]),Math.abs(b[1]))*1.000001+1e-9));
    })) return false;
    if (!Array.isArray(driftUs)) return false;
    if (!driftUs.length) return true;
    return decks.every(Boolean) && preview.seek===false && tapeTwo(preview.partial) &&
        tapeEvery(preview.partial,v=>v===false) && driftUs.length<=21000 &&
        driftUs.length<=Math.ceil(decks[0].frames*4/decks[0].sampleRate) &&
        tapeEvery(driftUs,n=>n===null || tapeInteger(n,-2000000,2000000)) &&
        driftUs.find(n=>n!==null)===0 && driftUs.filter(n=>n!==null).length>=2;
}

// The first six columns of each picture row follow this order. Preserve
// each deck's own sample index (including gaps), never just the paired rows.
export const pictureMetrics=[
    ['Picture activity','bits','bits',1], ['Peak regional activity','peak','bits',1],
    ['Mean luma','luma','code',1000], ['Contrast','contrast','code',1000],
    ['Near black','black','%',1000], ['Still duration','still','s',1000000]
];
function validTapePicture(p,preview) {
    if (!preview?.pairs?.length || !tapeTwo(preview.timesUs) ||
        !tapeKeys(p,['side','metric','decks']) || !tapeInteger(p.side,0,1) ||
        !pictureMetrics.some(([,key])=>p.metric===key) || !tapeTwo(p.decks)) return false;
    const hash=v=>v===null || tapeInteger(v,0,64);
    return tapeEvery(p.decks,(rows,side)=>{
        const times=preview.timesUs[side];
        return Array.isArray(times) && Array.isArray(rows) && rows.length===times.length &&
            tapeInteger(rows.length,1,16000) && tapeEvery(rows,(row,i)=>{
                if (!Array.isArray(row) || row.length!==7 || !tapeInteger(times[i]) || !tapeInteger(times[0])) return false;
                const [bits,peak,luma,contrast,black,still,gap]=row;
                return hash(bits) && hash(peak) && tapeInteger(luma,0,255000) &&
                    tapeInteger(contrast,0,255000) && tapeInteger(black,0,100000) &&
                    tapeInteger(still,0,times[i]-times[0]) && tapeInteger(gap,0,i?2:0) &&
                    ((i>0 && !gap) || (bits===null && peak===null && still===0));
            });
    });
}

// Count display positions as reviewSteps does. Between two verified rows
// the longer side determines the number of steps. A missing side stays null.
// Call only after checking the ordered sample map.
export function savedGap({preview:p,selection,likely}) {
    const step=selection?.gapStep;
    if (step==null || !p) return null;
    let a=0,b=0,offset=step;
    for (let k=0;k<=p.pairs.length;k++) {
        const [endA,endB]=p.pairs[k] ?? [p.timesUs[0].length,p.timesUs[1].length];
        const width=Math.max(endA-a,endB-b);
        if (offset===width) return null; // Matched position or past the end.
        if (offset<width) {
            const indices=[a+offset<endA?a+offset:null,b+offset<endB?b+offset:null];
            const hint=likely?.starts.some(i=>i===indices[0] || i+1===indices[0]);
            return {step,indices,likely:!!hint};
        }
        offset-=width+1;
        a=endA+1;
        b=endB+1;
    }
    return null;
}

// Each recorded hint describes a two-picture hole between identity
// anchors. Only the original comparison can supply the visual evidence.
// Validate its context here without inferring new matches from clocks.
function validLikely(p,hints) {
    if (!tapeKeys(hints,['reason','starts']) || hints.reason!=='similar-neighbors' ||
        !Array.isArray(hints.starts) || !hints.starts.length || hints.starts.length>=p.pairs.length ||
        p.seek || [p.skipped,p.partial,p.truncated].some(flags=>flags.some(Boolean))) return false;
    const [a,b]=p.timesUs;
    if (a.length!==b.length || a.some((t,i)=>Math.abs(t-b[i])>2) ||
        p.pairs.some(([x,y])=>x!==y)) return false;
    let k=0;
    return tapeEvery(hints.starts,(i,j)=>{
        if (!tapeInteger(i,1,a.length-3) || (j && i<=hints.starts[j-1])) return false;
        while (k<p.pairs.length && p.pairs[k][0]<i-1) k++;
        return p.pairs[k]?.[0]===i-1 && p.pairs[k+1]?.[0]===i+2;
    });
}

// Preview readings are a dense row per matched pair. A rating may have
// been entered on a gap, which deliberately has no pair number.
function tapeObservations(s) {
    if ('picture' in s && !validTapePicture(s.picture,s.preview)) return false;
    if ('audio' in s && !validTapeAudio(s.audio,s.preview)) return false;
    const n=s.preview?.pairs?.length;
    if ('readings' in s && !(n && Array.isArray(s.readings) && s.readings.length===n &&
        tapeEvery(s.readings,row=>tapeTwo(row) && tapeInteger(row[0],0,64) &&
            Number.isFinite(row[1]) && row[1]>=0 && row[1]<=65025))) return false;
    if ('ratings' in s && !(n && Array.isArray(s.ratings) && tapeInteger(s.ratings.length,1,128) &&
        tapeEvery(s.ratings,r=>tapeKeys(r,['type','score','pair']) && tapeInteger(r.score,1,5) &&
            ['overall','detail','motion','banding','audio','sync'].includes(r.type) &&
            (r.pair===null || tapeInteger(r.pair,1,n))))) return false;
    return true;
}

// Local shelf exports have no receipt yet. Apply the same measurement
// checks here and compare the saved pair count independently on import.
export function measuredTapeSettings(s,hashes,hasPackets=false,transport) {
    if (!tapeCues(s)||('vmaf' in s&&!tapeVmaf(s.vmaf,hashes))||
        ('vmaf_graph' in s&&!tapeGraph(s.vmaf_graph,s.vmaf))||!tapeSelection(s,transport)||!tapeObservations(s)) return false;
    const p=s.preview, e=s.experiment;
    // No sampled timeline was captured. Keep this distinct from a preview
    // that was captured but had no paired frames.
    if (p==null) return (hasPackets || 'vmaf' in s) && e==null && !('likely' in s) && s.selection?.gapStep==null;
    if (!tapeKeys(p,['timesUs','pairs','skipped','partial','truncated','seek'])||typeof p.seek!=='boolean'||
        !['skipped','partial','truncated'].every(k=>tapeTwo(p[k])&&tapeEvery(p[k],v=>typeof v==='boolean'))||
        !tapeTwo(p.timesUs)||!tapeEvery(p.timesUs,seq=>Array.isArray(seq)&&seq.length>0&&seq.length<=16000&&
            tapeEvery(seq,(time,i)=>tapeInteger(time)&&(i===0||time>seq[i-1])))||
        !Array.isArray(p.pairs)||p.pairs.length>16000||
        !tapeEvery(p.pairs,(row,i)=>tapeTwo(row)&&tapeEvery(row,(index,side)=>
            tapeInteger(index,0,p.timesUs[side].length-1)&&(i===0||index>p.pairs[i-1][side])))) return false;
    if ('likely' in s && !validLikely(p,s.likely)) return false;
    if (s.selection?.gapStep!=null && !savedGap(s)) return false;
    if (e==null) return true;
    if (!tapeKeys(e,['rates','pairIndex','mse','distance'])||!tapeTwo(e.rates)||
        !tapeEvery(e.rates,rate=>tapeInteger(rate,1,20000))||e.rates[0]>=e.rates[1]||
        !Number.isFinite(e.mse)||e.mse<=0||e.mse>65025||!tapeInteger(e.distance,0,64)||
        p.pairs.length<3||!tapeInteger(e.pairIndex,0,p.pairs.length-1)||
        p.seek||p.skipped.some(Boolean)||p.partial.some(Boolean)||s.startMs[0]%1000) return false;
    const elapsed=p.timesUs[0][p.pairs[e.pairIndex][0]]-s.startMs[0]*1000;
    return elapsed>=0&&(s.lengthMs==null||(!(s.lengthMs%1000)&&elapsed<s.lengthMs*1000));
}

// Native Tape.reopen already checked the bytes. Bind the files supplied by
// its one-shot picker in recipe order, even if WebKit returns another order.
// Never pass a path or a metadata file to the native capture bridge.
export function nativeQueueFiles({format,decks,settings,queue},files,member) {
    if (format!=='groovy-tape/1'||!tapeTwo(decks)||!tapeHash(queue?.queue_sha256)||
        queue.variant!=='VB01'||!Array.isArray(queue.history)||queue.history.length||
        !Array.isArray(queue.tracks)||!queue.tracks.length||!queue.tracks.every(tapeTrack)||
        !tapeRecipe(queue.recipe,queue.tracks.length)||!tapeSettings(settings,queue)||
        files.length!==1+queue.tracks.length||decks[0]?.side!=='a'||decks[1]?.side!=='b'||
        decks[1].sha256!==queue.tracks[0].sha256||decks[1].bytes!==queue.tracks[0].bytes) return null;
    const source=[decks[0],...queue.tracks].map(({bytes},i)=>{
        const slot=i===0?'a':i===1?'b':'vb0'+i;
        if (member) return member(slot,'mp4',bytes);
        return files.find(f=>f.name===slot.toUpperCase()+'.mp4' && f.size===bytes);
    });
    return source.every(Boolean)?source:null;
}

export async function verifyTapeFolder(files,{pin='',progress}={}) {
    if (!globalThis.crypto?.subtle) throw new Error('Use HTTPS or localhost to verify a TapeDeck comparison.');
    const selected=new Map();
    const choose='Choose one complete export with Tape.json and either Queue.json or Review.json.';
    const queue=Array.from(files).some(file=>file?.name==='Queue.json');
    if (pin && !queue) throw new Error('A worker SHA-256 needs Queue.json. Clear it to open a saved pair.');
    const allowed=queue?/^(?:(?:Tape|Queue|sweep)\.json|(?:[AB]|VB0[2-6])\.mp4)$/:
        /^(?:(?:Tape|Review)\.json|[AB]\.(?:mp4|mov|webm))$/;
    let directory;
    for (const file of files) {
        if (!(file instanceof File)) throw new Error(choose);
        const path=file.webkitRelativePath||file.name;
        const parent=path.slice(0,-file.name.length);
        if ((parent&&!/^[^/]+\/$/.test(parent))||!path.endsWith(file.name)||
            (directory!==undefined&&directory!==parent)) throw new Error(choose);
        directory=parent;
        if (file.name==='.DS_Store') continue;
        if (!allowed.test(file.name)||selected.has(file.name)||!file.size) throw new Error(choose);
        selected.set(file.name,file);
    }
    const index=selected.get('Tape.json'),receipt=selected.get(queue?'Queue.json':'Review.json');
    if (!index||!receipt||(!queue&&selected.size!==4)) throw new Error(choose);
    if (index.size>4*1024*1024||receipt.size>65536) throw new Error('This comparison exceeds the TapeDeck report limits.');
    const read=async file=>{
        try {
            const data=await file.arrayBuffer();
            if (data.byteLength===file.size) return data;
        } catch { /* Do not repeat local file paths in errors. */ }
        throw new Error('A selected file changed or became unavailable. Choose the original export again.');
    };
    const hash=async bytes=>Array.from(await digest(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    const parse=bytes=>{
        try {return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch {throw new Error('Unreadable TapeDeck metadata. Export the pair again.');}
    };
    // A queue export is its own object. Never invent a TapeDeck library ID,
    // history entry or measurements from the worker manifest.
    async function queueReview() {
        const sweep=selected.get('sweep.json');
        if (!sweep||sweep.size>8192) throw new Error(choose);
        const raw=await read(receipt), sum=await hash(raw);
        if (pin && pin!==sum) throw new Error('Queue.json differs from the supplied export SHA-256.');
        const archive=parse(raw), recipeBytes=await read(sweep), recipe=parse(recipeBytes);
        if (!tapeKeys(archive,['schema','source','sweep_sha256','variants'])||
            archive.schema!=='videobench.queue-tape.v1'||!tapeKeys(archive.source,['bytes','sha256'])||
            !tapeInteger(archive.source.bytes,1)||!tapeHash(archive.source.sha256)||
            await hash(recipeBytes)!==archive.sweep_sha256||!Array.isArray(archive.variants)||
            !archive.variants.length||selected.size!==archive.variants.length+4||
            !tapeRecipe(recipe,archive.variants.length)||
            !archive.variants.every((t,i)=>tapeTrack(t,i)&&tapeHash(t.manifest_sha256)&&
                t.attempts&&t.frames&&t.width&&t.height&&
                (!recipe.variants[i].width||(recipe.variants[i].width===t.width&&recipe.variants[i].height===t.height))&&
                t.codec===batchCodecs[recipe.variants[i].codec??'libx264']))
            throw new Error('The queue and recipe do not match. Choose the complete worker export.');
        return {queue_sha256:sum,source:archive.source,variant:'VB01',recipe,tracks:archive.variants,history:[]};
    }
    const review=queue?await queueReview():parse(await read(receipt));
    const raw=await read(index);
    if (!queue&&(!tapeReview(review)||await hash(raw)!==review.tape_sha256))
        throw new Error('The TapeDeck receipt does not match this comparison. Export the pair again.');
    const tape=parse(raw);
    const keys=['format','decks','settings'];
    if (review.schema==='ensomnia.review.v2') {
        keys.push('review_id');
        if (tape?.review_id!==review.selected_review_id)
            throw new Error('The selected review does not match this pair. Export it again.');
    }
    const {packets,...metrics}=tape?.settings??{};
    if (!tapeKeys(tape,keys)||tape.format!=='groovy-tape/1'||!tapeTwo(tape.decks)||
        (packets!==undefined && (queue || review.schema!=='ensomnia.review.v2' || !validRemuxPackets(tape.settings,tape.decks,true)))||
        !tapeSettings(metrics,review,tape.decks.map(d=>d?.sha256),packets!==undefined))
        throw new Error('Invalid saved cues, frame pairs or VMAF measurements. Export the comparison again.');
    const track=review.tracks.find(t=>t.id===review.variant);
    const media={};
    for (const [i,side] of ['a','b'].entries()) {
        const deck=tape.decks[i],letter=side.toUpperCase();
        if (!tapeKeys(deck,['side','label','ext','bytes','sha256'])||deck.side!==side||
            !['mp4','mov','webm'].includes(deck.ext)||!tapeInteger(deck.bytes,1)||!tapeHash(deck.sha256)||
            deck.label!==(i?review.variant:'master')+'.'+deck.ext||
            (queue&&!i&&(deck.sha256!==review.source.sha256||deck.bytes!==review.source.bytes))||
            (i&&(deck.sha256!==track.sha256||deck.bytes!==track.bytes)))
            throw new Error('Deck '+letter+' does not match the saved track. Export the pair again.');
        const file=selected.get(letter+'.'+deck.ext);
        if (!file||file.size!==deck.bytes) throw new Error('Choose the original deck '+letter+' file from this export.');
        media[side]=file;
    }
    // Only fixed slot names are permitted. Verify even the unselected slots
    // before replacing a deck. Web Crypto hashes one whole file at a time.
    const outputs=queue?review.tracks.map((t,i)=>i?selected.get(t.id+'.mp4'):media.b):[media.b];
    for (const [i,file] of [media.a,...outputs].entries()) {
        const expected=i>1?review.tracks[i-1]:tape.decks[i];
        const label=i>1?expected.id:'Deck '+(i?'B':'A');
        if (!file||file.size!==expected.bytes) throw new Error(choose);
        if (file.size>MAX_SAVED_BYTES) throw new Error(label+' exceeds the browser limit of 256 MiB per file.');
        progress?.(i+1,outputs.length+1);
        if (await hash(await read(file))!==expected.sha256)
            throw new Error(label+' has changed. Choose the original export.');
    }
    return {media,tape,review,outputs};
}

// The delivery receipt describes both HLS and continuous streams. Validate
// its inventory by constructing the only permitted keys locally. Never open
// a playlist or segment. Only caller-selected continuous files are hashed.
function validDelivery(r) {
    if (!tapeKeys(r,['schema','master','target_duration','segments','duration_us','variants','offset_90khz','files']) ||
        r.schema!=='videobench.delivery.v1' || r.master!=='master.m3u8' || r.offset_90khz!==180000 ||
        !tapeInteger(r.target_duration,1,10) || !tapeInteger(r.segments,1,100000) || !tapeInteger(r.duration_us,1) ||
        !Array.isArray(r.variants) || !tapeInteger(r.variants.length,1,6) ||
        !r.files || typeof r.files!=='object' || Array.isArray(r.files) ||
        Object.keys(r.files).length!==1+r.variants.length*(2+r.segments)) return false;
    const entry=name=>{
        const f=r.files[name];
        return tapeKeys(f,['bytes','sha256']) && tapeInteger(f.bytes,1) && tapeHash(f.sha256);
    };
    if (!entry(r.master)) return false;
    const ids=new Set();
    for (const v of r.variants) {
        if (!tapeKeys(v,['id','playlist','transport','bytes','bandwidth','average_bandwidth','width','height',
            'fps','codecs','audio','pictures','audio_packets'])) return false;
        const {id,width,height,fps,audio,pictures,audio_packets}=v;
        if (typeof id!=='string' || !/^VB0[1-6]$/.test(id) || ids.has(id) ||
            v.playlist!==id+'/index.m3u8' || v.transport!==id+'.ts' || !entry(v.playlist) || !entry(v.transport) ||
            !tapeInteger(width,1,3840) || !tapeInteger(height,1,3840) || width*height>3840*2160 ||
            typeof fps!=='string' || !/^[1-9]\d{0,11}(?:\/[1-9]\d{0,11})?$/.test(fps) ||
            typeof audio!=='boolean' || typeof v.codecs!=='string' ||
            !/^avc1\.[\da-fA-F]{6}(?:,mp4a\.40\.2)?$/.test(v.codecs) || audio!==v.codecs.includes(',') ||
            !tapeInteger(pictures,r.segments,100000) || !tapeInteger(audio_packets,0,100000-pictures) ||
            audio!==(audio_packets>0) || pictures!==r.variants[0].pictures || audio_packets!==r.variants[0].audio_packets ||
            ![v.bytes,v.bandwidth,v.average_bandwidth].every(n=>tapeInteger(n,1))) return false;
        ids.add(id);
        const [num,den=1]=fps.split('/').map(Number);
        if (num<den || num>240*den) return false;
        // variants[].bytes sums HLS segments. The continuous file has a
        // separate byte count and digest under files["VBnn.ts"].
        let bytes=0;
        for (let i=0;i<r.segments;i++) {
            const name=id+'/seg-'+String(i).padStart(5,'0')+'.ts';
            if (!entry(name)) return false;
            bytes+=r.files[name].bytes;
        }
        if (bytes!==v.bytes) return false;
    }
    return true;
}

export async function verifyDeliveryFiles(files,{progress,cancelled}={}) {
    const choose='Choose receipt.json and one or more original VB01.ts through VB06.ts files from one delivery.';
    const current=()=>{ if (cancelled?.()) throw new DOMException('Cancelled','AbortError'); };
    current();
    if (!globalThis.crypto?.subtle) throw Error('Use HTTPS or localhost to verify a delivery.');
    const selected=new Map();
    let directory;
    for (const file of files) {
        if (!(file instanceof File)) throw Error(choose);
        const name=file.name, path=file.webkitRelativePath||name;
        if (name==='.DS_Store' || /^(?:master\.m3u8|index\.m3u8|seg-\d{5}\.ts)$/.test(name)) continue;
        const parent=path.slice(0,-name.length);
        if (!/^(?:receipt\.json|VB0[1-6]\.ts)$/.test(name) || selected.has(name) || !path.endsWith(name) ||
            (parent && !/^(?!\.{1,2}\/)[^/\\]+\/$/.test(parent)) || (directory!==undefined && directory!==parent))
            throw Error(choose);
        directory=parent;
        selected.set(name,file);
    }
    const receipt=selected.get('receipt.json');
    selected.delete('receipt.json');
    if (!receipt || !selected.size) throw Error(choose);
    if (!tapeInteger(receipt.size,1,4*1024**2)) throw Error('Choose a nonempty receipt.json up to 4 MiB.');
    const read=async file=>{
        let data;
        try { data=await file.arrayBuffer(); } catch { /* Keep local paths private. */ }
        current();
        if (data?.byteLength!==file.size) throw Error('A delivery file changed or is unavailable. Select it again.');
        return data;
    };
    const raw=await read(receipt);
    let r;
    try { r=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)); }
    catch { throw Error('Unreadable receipt.json. Choose the original delivery receipt.'); }
    if (!validDelivery(r)) throw Error('Invalid delivery receipt. Choose the original v1 receipt.json.');
    const rows=[];
    for (const [name,file] of selected) {
        const v=r.variants.find(item=>item.transport===name);
        if (!v) throw Error('A selected stream is missing from this delivery receipt.');
        if (!tsFile(file)) throw Error(v.id+' needs a TS recording of 188 bytes to 256 MiB.');
        if (file.size!==r.files[name].bytes) throw Error(v.id+' size differs from the receipt.');
        const {id,width,height,fps,audio,pictures,bandwidth,average_bandwidth}=v;
        rows.push({id,file,width,height,fps,audio,pictures,bandwidth,average_bandwidth});
    }
    rows.sort((a,b)=>a.id.localeCompare(b.id));
    for (const [i,{id,file}] of rows.entries()) {
        current();
        const hash=hex(await digest(await read(file)));
        current();
        if (hash!==r.files[file.name].sha256) throw Error(id+' SHA-256 differs from the receipt. Choose the original file.');
        progress?.(i+1,rows.length);
    }
    current();
    return rows;
}

// A batch review is a numeric notebook. Keep it separate from playable
// previews and tapes, keyed by the digest of the verified worker receipt.
const reviewLimit=9*1024*1024, maxReviewMs=Math.floor(Number.MAX_SAFE_INTEGER/1000);
function validPairMap(report) {
    if (report===null) return true;
    if (!tapeKeys(report,['timesUs','pairs','position','skipped','truncated','seek','gapStep']) ||
        typeof report.seek!=='boolean' || ![report.skipped,report.truncated].every(
            flags=>tapeTwo(flags)&&flags.every(x=>typeof x==='boolean'))) return false;
    const {timesUs,pairs,position}=report;
    return tapeTwo(timesUs) && timesUs.every(times=>Array.isArray(times) && tapeInteger(times.length,1,16000) &&
        times.every((t,i)=>tapeInteger(t)&&(!i||t>times[i-1]))) &&
        Array.isArray(pairs) && pairs.length<=16000 && tapeInteger(position,0,Math.max(0,pairs.length-1)) &&
        (report.gapStep===undefined || tapeInteger(report.gapStep,0,timesUs[0].length+timesUs[1].length-1)) &&
        pairs.every((p,i)=>Array.isArray(p)&&p.length===4&&
            timesUs.every((times,j)=>tapeInteger(p[j],0,times.length-1)&&(!i||p[j]>pairs[i-1][j]))&&
            tapeInteger(p[2],0,64)&&Number.isFinite(p[3])&&p[3]>=0&&p[3]<=65025);
}
// One saved measurement belongs to one output slot. The caller supplies
// hashes from checked media or a verified worker receipt, never file labels.
export function validTrackMeasurement(m,slot,hashes,pairs) {
    if (!tapeKeys(m,['slot','vmaf','vmaf_graph','cursor','ratings']) || m.slot!==slot ||
        !('vmaf' in m || 'ratings' in m)) return false;
    if ('vmaf' in m && !tapeVmaf(m.vmaf,hashes)) return false;
    if ('vmaf_graph' in m && !tapeGraph(m.vmaf_graph,m.vmaf)) return false;
    if ('cursor' in m && !tapeSelection({selection:{quality:m.cursor},vmaf_graph:m.vmaf_graph})) return false;
    return !('ratings' in m) || tapeObservations({preview:{pairs},ratings:m.ratings});
}
export function validQueueReview(v,sha256,count,receipt) {
    return tapeHash(sha256)&&tapeInteger(count,1,6)&&
        tapeKeys(v,['schema','sha256','active','startMs','lengthMs','split','tracks','history'])&&
        v.schema==='videobench.queue-review.v1'&&v.sha256===sha256&&tapeInteger(v.active,0,count-1)&&
        tapeInteger(v.startMs,0,maxReviewMs)&&(v.lengthMs===null||tapeInteger(v.lengthMs,1,maxReviewMs))&&tapeInteger(v.split,0,100)&&
        Array.isArray(v.tracks)&&v.tracks.length===count&&tapeEvery(v.tracks,(t,i)=>
            tapeKeys(t,['cueMs','report','measurement'])&&tapeInteger(t.cueMs,0,maxReviewMs)&&validPairMap(t.report)&&
            (!('measurement' in t) || validTrackMeasurement(t.measurement,i,
                [receipt?.source?.sha256,receipt?.tracks?.[i]?.sha256],t.report?.pairs)))&&
        Array.isArray(v.history)&&v.history.length<=24&&v.history.every(h=>Array.isArray(h)&&h.length===3&&
            tapeInteger(h[0],0,count-1)&&tapeInteger(h[1],0,16000)&&tapeInteger(h[2]));
}
export async function queueReviewStorage(mode,sha256,count,desktop,review,receipt) {
    if (!['load','save','clear'].includes(mode)||!tapeHash(sha256)||!tapeInteger(count,1,6)) throw Error('Invalid batch.');
    const request={op:mode+'QueueReview',sha256};
    if (mode==='save') {
        if (!validQueueReview(review,sha256,count,receipt)) throw Error('Invalid review.');
        request.state=JSON.stringify(review);
        if (request.state.length>reviewLimit) throw Error('Review is too large.');
    }
    const value=desktop ? await desktop.postMessage(request) : await transact(mode,null,(store,done)=>{
        if (mode==='load') {
            const get=store.get(sha256);
            get.onsuccess=()=>done(get.result??null);
        } else {
            if (mode==='save') store.put(request.state,sha256);
            else store.delete(sha256);
            done(true);
        }
    },REVIEWS);
    if (mode!=='load') {
        if (value!==true) throw Error('Could not change this review.');
        return;
    }
    if (value===null) return null;
    if (typeof value==='string'&&value.length<=reviewLimit) {
        const data=JSON.parse(value);
        if (validQueueReview(data,sha256,count,receipt)) return data;
    }
    throw Error('Invalid saved batch review.');
}

const votesInFlight=new Map();
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
const ratingDigest=async fields=>hex(await digest(new TextEncoder().encode(JSON.stringify(fields))));
export async function ratingKey(files,settings,signal) {
    // Reuse the full bounded file read used for Saved results. Names and
    // modification dates can't identify the encode or its analysis window.
    const pair=await comparisonKey(files,settings,signal);
    return ratingDigest(['tapedeck.ratings.v1',pair,settings.scan,settings.picture]);
}
function validVotes(rows,group) {
    return Array.isArray(rows) && rows.length<=128 && rows.every(r=>
        tapeKeys(r,['type','score','pair','a','b','batch']) &&
        ['overall','motion','audio','sync','detail','banding'].includes(r.type) &&
        tapeInteger(r.score,1,5) && (group || 'batch' in r ? tapeHash(r.batch) : true) &&
        (r.pair===null ? r.a===null && r.b===null :
            tapeInteger(r.pair,1,16000) && tapeInteger(r.a) && tapeInteger(r.b)));
}
// Serialize reads behind prior taps, even when the user switches encodes
// before WebKit has finished the previous write. Empty arrays are tombstones
// so reopening an older preview cannot undo an explicit Clear.
export function ratingStorage(key,desktop,rows,group=false) {
    if (!tapeHash(key) || (rows!==undefined && !validVotes(rows,group)))
        return Promise.reject(Error('Invalid tape ratings.'));
    const state=rows===undefined ? null : JSON.stringify(rows);
    const save=state!==null;
    const perform=async()=>{
        const sha256=group?await ratingDigest(['collected',key]):key;
        const value=desktop ? await desktop.postMessage(save?{op:'saveRatings',sha256,state}:
            {op:'loadRatings',sha256}) : await transact(save?'save':'load',null,(store,done)=>{
                if (save) { store.put(state,sha256); done(true); }
                else {
                    const get=store.get(sha256);
                    get.onsuccess=()=>done(get.result??null);
                }
            },RATINGS);
        if (save && value===true) return;
        if (!save && value===null) return null;
        if (!save && typeof value==='string' && value.length<=32768) {
            const data=JSON.parse(value);
            if (validVotes(data,group)) return data;
        }
        throw Error('Cannot read or write tape ratings.');
    };
    // The native queue drains posted saves on quit. Hand each tap directly
    // to that queue before waiting for an earlier reply.
    if (desktop && !group) return perform();
    const task=(votesInFlight.get(key) || Promise.resolve()).catch(()=>{}).then(perform);
    votesInFlight.set(key,task);
    const done=()=>{ if (votesInFlight.get(key)===task) votesInFlight.delete(key); };
    task.then(done,done);
    return task;
}
export function readRatingFile(text,key) {
    const data=JSON.parse(text);
    if (!tapeKeys(data,['schema','comparison','votes']) ||
        data.schema!=='tapedeck.ratings.v1' || !tapeHash(key) || data.comparison!==key ||
        !validVotes(data.votes,true) || !data.votes.length) throw Error('Choose ratings from the same files and analysis window.');
    return data.votes;
}
