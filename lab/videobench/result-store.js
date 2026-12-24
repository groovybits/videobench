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

function open(create, signal) {
    check(signal);
    return new Promise((resolve, reject) => {
        if (!globalThis.indexedDB) throw new Error('Local result storage is unavailable.');
        const request = indexedDB.open(DATABASE, 1);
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

async function transact(mode, signal, action) {
    const db = await open(mode === 'save', signal);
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

export async function saveComparison(key, snapshot, bytes, signal) {
    check(signal);
    if (!validKey(key)) throw new TypeError('Invalid comparison key.');
    if (!validSize(bytes)) throw new RangeError('This comparison is too large to save.');
    return transact('save', signal, (store, _, abort) => {
        // Only read tiny compound keys. Never materialize older previews for eviction.
        const request = store.getAllKeys();
        request.onsuccess = () => {
            try {
                check(signal);
                const size = Math.max(bytes, estimate(snapshot));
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
                store.put({age, key, bytes:size, snapshot});
            } catch (error) { abort(error); }
        };
    });
}

export async function loadComparison(key, signal) {
    check(signal);
    if (!validKey(key)) throw new TypeError('Invalid comparison key.');
    return transact('load', signal, (store, set) => {
        const request = store.index('byKey').get(key);
        request.onsuccess = () => {
            const row = request.result;
            if (!row || row.key !== key || !validAge(row.age) || !validSize(row.bytes)) return;
            try {
                if (estimate(row.snapshot) <= row.bytes) set(row.snapshot);
            } catch { /* Invalid local data is a cache miss. */ }
        };
    });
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
