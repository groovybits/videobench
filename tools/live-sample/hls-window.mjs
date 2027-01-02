// SPDX-License-Identifier: LGPL-2.1-or-later
// In-memory collector for already validated, complete playlist segments.
// No requests or URI handling. See createHlsWindow's contract below.
const LIMIT = 96 * 1024 * 1024;
const INIT_LIMIT = 1024 * 1024;
const fail = code => ({ok:false, code});
const integer = n => Number.isSafeInteger(n) && n >= 0;
const equal = (a,b) => a.length === b.length && a.every((v,i)=>v===b[i]);

// validate(segment) must synchronously apply the existing reader's URI,
// playlist and media validation, including completeness, and return true.
// It must also reject encryption, byte ranges, partial segments and gaps.
// Each update is one complete, ordered, already parsed media playlist, with
// {sequence, discontinuity, duration, format:'ts'|'fmp4', bytes, init?} per
// segment. The reader must resolve and validate all URIs before calling it.
// This module never accepts or returns URIs. A new instance is required for
// each rendition or source. All updates are atomic. Inputs are copied.
// select(first,last) returns immutable Blobs; eviction only affects future
// selections. Retention is bounded by maxSegments and maxBytes, including init.
export function createHlsWindow({validate, maxSegments=64, maxBytes=LIMIT} = {}) {
    if (typeof validate !== 'function' || !integer(maxSegments) || maxSegments<1 || maxSegments>256 ||
        !integer(maxBytes) || maxBytes<1 || maxBytes>LIMIT) throw new TypeError('Invalid collector options');
    let entries=[], size=0, high=-1, firstSeen=-1, lastStart=-1, lastEnd=-1;
    function update(segments) {
        if (!Array.isArray(segments) || !segments.length || segments.length>256) return fail('unsupported');
        let staged=[], inputSize=0;
        for (let i=0;i<segments.length;i++) {
            const s=segments[i];
            if (!s || !integer(s.sequence) || !integer(s.discontinuity) ||
                (i && s.sequence!==segments[i-1].sequence+1) ||
                !Number.isFinite(s.duration) || s.duration<1 || s.duration>4 ||
                !['ts','fmp4'].includes(s.format) || !(s.bytes instanceof Uint8Array) || !s.bytes.length ||
                (s.format==='fmp4' ? !(s.init instanceof Uint8Array) || !s.init.length || s.init.length>INIT_LIMIT : s.init != null)) return fail('unsupported');
            inputSize+=s.bytes.length+(s.init?.length ?? 0);
            if (inputSize>LIMIT || s.bytes.length+(s.init?.length ?? 0)>maxBytes) return fail('unsupported');
            try { if (validate(s)!==true) return fail('unsupported'); } catch { return fail('unsupported'); }
            staged.push({sequence:s.sequence, discontinuity:s.discontinuity, duration:s.duration,
                format:s.format, bytes:Uint8Array.from(s.bytes), init:s.init ? Uint8Array.from(s.init) : null});
        }
        const start=staged[0].sequence, end=staged.at(-1).sequence;
        if (start<lastStart || end<lastEnd) return fail('expired');
        if (high>=0 && start>high+1) return fail('discontinuity');
        for (const s of staged) {
            const old=entries.find(e=>e.sequence===s.sequence);
            if (old && (old.discontinuity!==s.discontinuity || old.duration!==s.duration || old.format!==s.format ||
                !equal(old.bytes,s.bytes) || (!!old.init!==!!s.init) || (old.init && !equal(old.init,s.init)))) return fail('discontinuity');
        }
        if (firstSeen<0) firstSeen=start;
        let added=0;
        for (const s of staged) {
            if (s.sequence<=high) continue;
            entries.push(s); size+=s.bytes.length+(s.init?.length ?? 0); high=s.sequence; added++;
            while (entries.length>maxSegments || size>maxBytes) {
                const e=entries.shift(); size-=e.bytes.length+(e.init?.length ?? 0);
            }
        }
        lastStart=start; lastEnd=end;
        return {ok:true, added, retained:entries.length, bytes:size};
    }
    function select(first,last) {
        if (!integer(first) || !integer(last) || last<first || last-first>=maxSegments) return fail('unsupported');
        if (firstSeen<0 || first<firstSeen || first<entries[0].sequence || last>high) return fail('expired');
        const chosen=entries.filter(e=>e.sequence>=first && e.sequence<=last);
        if (chosen.length!==last-first+1) return fail('expired');
        const base=chosen[0];
        if (chosen.some(e=>e.discontinuity!==base.discontinuity || e.format!==base.format ||
            (base.init && !equal(base.init,e.init)))) return fail('discontinuity');
        return {ok:true, first, last, format:base.format, discontinuity:base.discontinuity,
            duration:chosen.reduce((n,e)=>n+e.duration,0),
            init:base.init ? new Blob([base.init],{type:'video/mp4'}) : null,
            segments:chosen.map(e=>new Blob([e.bytes],{type:e.format==='ts'?'video/mp2t':'video/mp4'}))};
    }
    return Object.freeze({update,select});
}
