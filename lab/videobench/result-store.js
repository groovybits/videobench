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
async function identity(file, signal) {
    const state = new Uint8Array(64);
    for (let start = 0; start < file.size; start += CHUNK) {
        check(signal);
        const end = Math.min(start + CHUNK, file.size);
        const data = await readChunk(file.slice(start, end), signal);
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
            if (database === REVIEWS) {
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

// One offline pair from "tapedeck open". Treat all JSON and names as untrusted.
// The receipt binds the selected track and media to the comparison. It establishes
// internal consistency only. Authenticating the publisher requires a separate pin.
const tapeInteger=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const tapeHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const tapeKeys=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
    Object.keys(v).every(k=>keys.includes(k));
const tapeTwo=v=>Array.isArray(v)&&v.length===2;

function tapeVariant(v) {
    if (!tapeKeys(v,['preset','codec','pixel_format','fps','crf','bitrate_kbps','max_gop',
        'max_b_frames','width','height','audio_kbps']) ||
        !('preset' in v) || ('crf' in v)===('bitrate_kbps' in v) || ('width' in v)!==('height' in v)) return false;
    return Object.entries(v).every(([field,x])=>{
        switch (field) {
            case 'preset': return ['ultrafast','superfast','veryfast','faster','fast','medium','slow','slower','veryslow'].includes(x);
            case 'codec': return ['libx264','libx265'].includes(x);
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
        (t.codec===undefined||['h264','hevc'].includes(t.codec))&&
        (t.manifest_sha256===undefined||tapeHash(t.manifest_sha256))&&
        (t.elapsed_ms==null||tapeInteger(t.elapsed_ms))&&
        ['frames','width','height','attempts'].every(k=>t[k]===undefined||tapeInteger(t[k],1));
}

function tapeReview(r) {
    if (!tapeKeys(r,['schema','tape_id','variant','tape_sha256','recipe','tracks','history'])||
        r.schema!=='ensomnia.review.v1'||!tapeHash(r.tape_id)||!tapeHash(r.tape_sha256)||
        !Array.isArray(r.tracks)||r.tracks.length<1||r.tracks.length>16||!r.tracks.every(tapeTrack)||
        !r.tracks.some(t=>t.id===r.variant)||!Array.isArray(r.history)||r.history.length>64||
        !r.history.every(h=>tapeKeys(h,['variant','parent','pairs'])&&tapeHash(h.parent)&&
            r.tracks.some(t=>t.id===h.variant)&&tapeInteger(h.pairs,0,16000))) return false;
    return r.recipe===null||tapeRecipe(r.recipe,r.tracks.length);
}

function tapeRecipe(q,count) {
    return tapeKeys(q,['schema','seconds','start_seconds','variants'])&&
        q.schema==='videobench.sweep.v1'&&Array.isArray(q.variants)&&q.variants.length<=6&&
        q.variants.length===count&&q.variants.every(tapeVariant)&&
        (q.start_seconds===undefined||tapeInteger(q.start_seconds,0,2147483647))&&
        (q.seconds==='end'||tapeInteger(q.seconds,1,2147483647));
}

function tapeSettings(s,review) {
    const limit=Math.floor(Number.MAX_SAFE_INTEGER/1000);
    if (!tapeKeys(s,['sides','startMs','lengthMs','preview','experiment'])||
        !tapeTwo(s.sides)||s.sides[0]!=='a'||s.sides[1]!=='b'||
        !tapeTwo(s.startMs)||!s.startMs.every(n=>tapeInteger(n,0,limit))||
        (s.lengthMs!=null&&!tapeInteger(s.lengthMs,1,limit))) return false;
    const p=s.preview, e=s.experiment;
    const saved=review.history.filter(h=>h.variant===review.variant).at(-1);
    if (!saved) {
        const q=review.recipe;
        return p==null&&e==null&&(!q||(s.startMs[0]===(q.start_seconds??0)*1000&&s.startMs[1]===0&&
            (q.seconds==='end'?s.lengthMs==null:s.lengthMs===q.seconds*1000)));
    }
    if (!tapeKeys(p,['timesUs','pairs','skipped','partial','truncated','seek'])||typeof p.seek!=='boolean'||
        !['skipped','partial','truncated'].every(k=>tapeTwo(p[k])&&p[k].every(v=>typeof v==='boolean'))||
        !tapeTwo(p.timesUs)||!p.timesUs.every(seq=>Array.isArray(seq)&&seq.length>0&&seq.length<=16000&&
            seq.every((time,i)=>tapeInteger(time)&&(i===0||time>seq[i-1])))||
        !Array.isArray(p.pairs)||p.pairs.length!==saved.pairs||
        !p.pairs.every((row,i)=>tapeTwo(row)&&row.every((index,side)=>
            tapeInteger(index,0,p.timesUs[side].length-1)&&(i===0||index>p.pairs[i-1][side])))) return false;
    if (e==null) return true;
    if (!tapeKeys(e,['rates','pairIndex','mse','distance'])||!tapeTwo(e.rates)||
        !e.rates.every(rate=>tapeInteger(rate,1,20000))||e.rates[0]>=e.rates[1]||
        !Number.isFinite(e.mse)||e.mse<=0||e.mse>65025||!tapeInteger(e.distance,0,64)||
        p.pairs.length<3||!tapeInteger(e.pairIndex,0,p.pairs.length-1)||
        p.seek||p.skipped.some(Boolean)||p.partial.some(Boolean)||s.startMs[0]%1000) return false;
    const elapsed=p.timesUs[0][p.pairs[e.pairIndex][0]]-s.startMs[0]*1000;
    return elapsed>=0&&(s.lengthMs==null||(!(s.lengthMs%1000)&&elapsed<s.lengthMs*1000));
}

// Native Tape.reopen already checked the bytes. Bind the files supplied by
// its one-shot picker in recipe order, even if WebKit returns another order.
// Never pass a path or a metadata file to the native capture bridge.
export function nativeQueueFiles({format,decks,settings,queue},files) {
    if (format!=='groovy-tape/1'||!tapeTwo(decks)||!tapeHash(queue?.queue_sha256)||
        queue.variant!=='VB01'||!Array.isArray(queue.history)||queue.history.length||
        !Array.isArray(queue.tracks)||!queue.tracks.length||!queue.tracks.every(tapeTrack)||
        !tapeRecipe(queue.recipe,queue.tracks.length)||!tapeSettings(settings,queue)||
        files.length!==1+queue.tracks.length||decks[0]?.side!=='a'||decks[1]?.side!=='b'||
        decks[1].sha256!==queue.tracks[0].sha256||decks[1].bytes!==queue.tracks[0].bytes) return null;
    const source=[decks[0],...queue.tracks].map(({bytes},i)=>{
        const name=(i===0?'A':i===1?'B':'VB0'+i)+'.mp4';
        return files.find(f=>f.name===name && f.size===bytes);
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
                t.codec===(recipe.variants[i].codec==='libx265'?'hevc':'h264')))
            throw new Error('The queue and recipe do not match. Choose the complete worker export.');
        return {queue_sha256:sum,source:archive.source,variant:'VB01',recipe,tracks:archive.variants,history:[]};
    }
    const review=queue?await queueReview():parse(await read(receipt));
    const raw=await read(index);
    if (!queue&&(!tapeReview(review)||await hash(raw)!==review.tape_sha256))
        throw new Error('The TapeDeck receipt does not match this comparison. Export the pair again.');
    const tape=parse(raw);
    if (!tapeKeys(tape,['format','decks','settings'])||tape.format!=='groovy-tape/1'||!tapeTwo(tape.decks)||
        !tapeSettings(tape.settings,review)) throw new Error('Invalid saved cues or frame pairs. Export the comparison again.');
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
export function validQueueReview(v,sha256,count) {
    return tapeHash(sha256)&&tapeInteger(count,1,6)&&
        tapeKeys(v,['schema','sha256','active','startMs','lengthMs','split','tracks','history'])&&
        v.schema==='videobench.queue-review.v1'&&v.sha256===sha256&&tapeInteger(v.active,0,count-1)&&
        tapeInteger(v.startMs,0,maxReviewMs)&&(v.lengthMs===null||tapeInteger(v.lengthMs,1,maxReviewMs))&&tapeInteger(v.split,0,100)&&
        Array.isArray(v.tracks)&&v.tracks.length===count&&v.tracks.every(t=>
            tapeKeys(t,['cueMs','report'])&&tapeInteger(t.cueMs,0,maxReviewMs)&&validPairMap(t.report))&&
        Array.isArray(v.history)&&v.history.length<=24&&v.history.every(h=>Array.isArray(h)&&h.length===3&&
            tapeInteger(h[0],0,count-1)&&tapeInteger(h[1],0,16000)&&tapeInteger(h[2]));
}
export async function queueReviewStorage(mode,sha256,count,desktop,review) {
    if (!['load','save','clear'].includes(mode)||!tapeHash(sha256)||!tapeInteger(count,1,6)) throw Error('Invalid batch.');
    const request={op:mode+'QueueReview',sha256};
    if (mode==='save') {
        if (!validQueueReview(review,sha256,count)) throw Error('Invalid review.');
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
        if (validQueueReview(data,sha256,count)) return data;
    }
    throw Error('Invalid saved batch review.');
}
