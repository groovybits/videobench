// GroovyVideoBench · opt-in import of one bounded HTTPS clip. This module runs only
// URL checks on the page. A new dedicated worker performs the selected GETs.
// The worker receives one URL, never a file, a preview or the other clip.
const MEDIA_LIMIT = 20 * 1024 * 1024;
const MANIFEST_LIMIT = 128 * 1024;
const INIT_LIMIT = 1024 * 1024;
const TIMEOUT = 15000;
const URL_ERROR = 'Use a public HTTPS URL ending in .mp4, .webm or .m3u8, without a login, custom port or fragment.';
const HLS_ERROR = 'Choose an unencrypted fMP4 media playlist with a same-origin init file and a 1–4 second segment. Master playlists, keys and byte ranges are unsupported.';
const NETWORK_ERROR = 'Could not read this clip. Check the URL and CORS access. Redirects and logins are unsupported.';
const TIME_ERROR = 'The HTTPS clip took too long to load. Try a shorter or smaller sample.';
const MEDIA_ERROR = 'The response is not a supported, self-contained MP4 or WebM clip.';
const SIZE_ERROR = 'Choose a clip no larger than 20 MiB.';
const LIST_SIZE_ERROR = 'Playlist exceeds 128 KiB.';
const INIT_SIZE_ERROR = 'HLS initialization exceeds 1 MiB.';
const messages = new Set([URL_ERROR, HLS_ERROR, NETWORK_ERROR, TIME_ERROR, MEDIA_ERROR,
    SIZE_ERROR, LIST_SIZE_ERROR, INIT_SIZE_ERROR]);
class FeedError extends Error {}
function invalid(reason) { throw new FeedError(reason); }

// Reject numeric addresses (including forms normalized by URL), reserved
// suffixes and common loopback aliases. Only the browser can resolve DNS.
// Visitors should choose media from hosts they trust.
const reserved = /(?:^|\.)(?:localhost|localdomain|local|internal|intranet|corp|home|lan|private|arpa|onion|alt|test|invalid|example|nip\.io|xip\.io|sslip\.io|lvh\.me|localtest\.me|localhost\.direct|local\.gd|vcap\.me)$/i;
function publicURL(raw, base) {
    if (typeof raw !== 'string' || !raw || raw.length > 4096 ||
        /[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069#\\]/u.test(raw)) invalid(URL_ERROR);
    if (!base && !/^https:\/\/[^/?#]/i.test(raw)) invalid(URL_ERROR);
    if (base && (/^\/\//.test(raw) || (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https:\/\/[^/?#]/i.test(raw)))) invalid(HLS_ERROR);
    const authority = /^https:\/\/([^/?#]+)/i.exec(raw)?.[1];
    if (authority && !/^[a-z0-9.-]+(?::443)?$/i.test(authority)) invalid(URL_ERROR);
    let url;
    try { url = new URL(raw, base); } catch { invalid(URL_ERROR); }
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 4096 ||
        host.length > 253 || !/\.[a-z]{2,63}$/.test(host) || reserved.test(host) ||
        !host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) invalid(URL_ERROR);
    if (base && url.origin !== base.origin) invalid(HLS_ERROR);
    return url;
}

export function validateFeedURL(raw) {
    const url = publicURL(typeof raw === 'string' ? raw.trim() : raw);
    if (!/\.(?:mp4|webm|m3u8)$/i.test(url.pathname)) invalid(URL_ERROR);
    return url;
}

// Match a small HLS subset. Fully validate the playlist before following
// either child URL. Duplicate maps, keys, ranges, variants, partial segments
// and all unknown EXT directives fail closed. No traversal of nested lists.
function playlist(bytes, root) {
    let text;
    try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
    catch { invalid(HLS_ERROR); }
    const lines = text.split(/\r?\n/);
    if (lines.shift() !== '#EXTM3U' || lines.length > 4096) invalid(HLS_ERROR);
    let init, waiting, pick, end = false;
    for (const line of lines) {
        if (!line) continue;
        if (end || line.length > 4096 || /[\u0000-\u001f\u007f]/.test(line)) invalid(HLS_ERROR);
        if (line.startsWith('#') && !line.startsWith('#EXT')) continue;
        const map = /^#EXT-X-MAP:URI="([^"]+)"$/.exec(line);
        if (map) {
            if (init || waiting !== undefined) invalid(HLS_ERROR);
            init = publicURL(map[1], root);
            if (!/\.(?:mp4|m4s)$/i.test(init.pathname)) invalid(HLS_ERROR);
        } else if (/^#EXT-X-(?:VERSION|TARGETDURATION|MEDIA-SEQUENCE|DISCONTINUITY-SEQUENCE):\d+$/.test(line) ||
                   /^#EXT-X-(?:PLAYLIST-TYPE:(?:VOD|EVENT)|INDEPENDENT-SEGMENTS|PROGRAM-DATE-TIME:[\dT.Z:+-]+)$/.test(line)) {
            continue;
        } else if (line === '#EXT-X-ENDLIST') {
            end = true;
        } else if (line.startsWith('#EXTINF:')) {
            const duration = /^#EXTINF:(\d{1,6}(?:\.\d{1,9})?),/.exec(line);
            if (!init || waiting !== undefined || !duration) invalid(HLS_ERROR);
            waiting = Number(duration[1]);
        } else {
            if (line.startsWith('#') || waiting === undefined) invalid(HLS_ERROR);
            const segment = publicURL(line, root);
            if (!/\.(?:m4s|mp4|cmfv)$/i.test(segment.pathname) || init.href === segment.href) invalid(HLS_ERROR);
            if (!pick && waiting >= 1 && waiting <= 4) pick = {init,segment,duration:waiting};
            waiting = undefined;
        }
    }
    if (!pick || waiting !== undefined) invalid(HLS_ERROR);
    return pick;
}

const types = {
    playlist: ['application/vnd.apple.mpegurl','application/x-mpegurl','audio/mpegurl','audio/x-mpegurl','text/plain'],
    mp4: ['video/mp4','application/mp4','application/octet-stream'],
    webm: ['video/webm','application/octet-stream'],
    init: ['video/mp4','application/mp4','application/octet-stream'],
    segment: ['video/mp4','application/mp4','video/iso.segment','application/octet-stream']
};
async function read(url, kind, limit, signal) {
    if (signal.aborted) invalid(TIME_ERROR);
    const response = await fetch(url.href, {
        method:'GET', mode:'cors', credentials:'omit', referrerPolicy:'no-referrer',
        redirect:'error', cache:'no-store', signal
    });
    const reader = response.body?.getReader();
    try {
        if (signal.aborted) invalid(TIME_ERROR);
        if (response.status !== 200 || response.redirected || !reader ||
            (response.url && response.url !== url.href)) invalid(NETWORK_ERROR);
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (!types[kind].includes(mime)) invalid(kind === 'playlist' ? HLS_ERROR : MEDIA_ERROR);
        const tooLarge = kind === 'playlist' ? LIST_SIZE_ERROR : kind === 'init' ? INIT_SIZE_ERROR : SIZE_ERROR;
        const length = response.headers.get('content-length');
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) invalid(tooLarge);
        // Length can be missing or compressed. Grow from actual decoded bytes,
        // keeping a single bounded buffer even with many tiny chunks.
        let data = new Uint8Array(0), size = 0;
        for (;;) {
            const {value,done} = await reader.read();
            if (signal.aborted) invalid(TIME_ERROR);
            if (done) break;
            if (value.length > limit - size) invalid(tooLarge);
            if (size + value.length > data.length) {
                const capacity = Math.max(65536, data.length * 2, size + value.length);
                const next = new Uint8Array(Math.min(capacity, limit));
                next.set(data.subarray(0, size));
                data = next;
            }
            data.set(value, size);
            size += value.length;
        }
        if (!size) invalid(MEDIA_ERROR);
        return data.subarray(0, size);
    } catch (err) {
        // Stop an unread or oversized body immediately. Never wait on the
        // remote endpoint to acknowledge cancellation before reporting failure.
        reader?.cancel().catch(()=>{});
        throw err;
    } finally {
        reader?.releaseLock();
    }
}

function checkMP4(data, kind) {
    // Recognize top-level ISO BMFF boxes without interpreting sample tables.
    // Browser decoding still checks playability, duration and resolution.
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const boxes = new Set();
    let offset = 0, count = 0;
    while (offset < data.length) {
        if (++count > 4096 || data.length - offset < 8) invalid(MEDIA_ERROR);
        const name = String.fromCharCode(...data.subarray(offset+4, offset+8));
        const size = view.getUint32(offset);
        if (size < 8 || size > data.length - offset ||
            (!offset && (kind === 'segment' ? !['styp','sidx','moof','emsg'].includes(name) : name !== 'ftyp'))) invalid(MEDIA_ERROR);
        if ((name === 'ftyp' || name === 'moov') && boxes.has(name)) invalid(MEDIA_ERROR);
        if (kind === 'segment' && name === 'mdat' && !boxes.has('moof')) invalid(HLS_ERROR);
        if (kind === 'init' && name === 'moof') invalid(HLS_ERROR);
        boxes.add(name);
        offset += size;
    }
    if (kind === 'segment') {
        if (!boxes.has('moof') || !boxes.has('mdat') || boxes.has('moov') || boxes.has('ftyp')) invalid(HLS_ERROR);
    } else if (!boxes.has('moov') || (kind === 'init' ? boxes.has('mdat') : !boxes.has('mdat'))) invalid(MEDIA_ERROR);
}

async function download(raw, signal) {
    const root = validateFeedURL(raw);
    if (/\.m3u8$/i.test(root.pathname)) {
        const {init,segment,duration} = playlist(await read(root,'playlist',MANIFEST_LIMIT,signal), root);
        const header = await read(init,'init',INIT_LIMIT,signal);
        checkMP4(header,'init');
        const payload = await read(segment,'segment',MEDIA_LIMIT - header.length,signal);
        checkMP4(payload,'segment');
        return {file:new File([header,payload],'HLS-segment.mp4',{type:'video/mp4'}), kind:'hls', name:'HLS segment', duration};
    }
    const ext = /\.webm$/i.test(root.pathname) ? 'webm' : 'mp4';
    const data = await read(root,ext,MEDIA_LIMIT,signal);
    if (ext === 'mp4') checkMP4(data,'mp4');
    else {
        const prefix = String.fromCharCode(...data.subarray(0,256));
        if (!prefix.startsWith('\x1a\x45\xdf\xa3') || !prefix.includes('webm')) invalid(MEDIA_ERROR);
    }
    return {file:new File([data],'HTTPS-clip.' + ext,{type:'video/' + ext}), kind:'direct', name:'HTTPS clip', duration:null};
}

if (typeof DedicatedWorkerGlobalScope !== 'undefined' && self instanceof DedicatedWorkerGlobalScope) {
    self.onmessage = async ({data}) => {
        self.onmessage = null;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT);
        try { self.postMessage(await download(data, controller.signal)); }
        catch (err) {
            // Never forward browser errors containing URLs or credentials.
            self.postMessage({error:controller.signal.aborted ? TIME_ERROR : err instanceof FeedError ? err.message : NETWORK_ERROR});
        } finally {
            clearTimeout(timer);
            controller.abort();
            self.close();
        }
    };
}

export async function loadFeed(raw, {signal} = {}) {
    const url = validateFeedURL(raw);
    const stopped = () => new DOMException('HTTPS import cancelled.', 'AbortError');
    if (signal?.aborted) throw stopped();
    return new Promise((resolve, reject) => {
        let worker;
        try { worker = new Worker(new URL('./feed.js', import.meta.url), {type:'module',credentials:'omit'}); }
        catch { return reject(new FeedError(NETWORK_ERROR)); }
        let finished = false;
        const finish = (fn, value) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            worker.onmessage = worker.onerror = worker.onmessageerror = null;
            worker.terminate();
            fn(value);
        };
        const abort = () => finish(reject, stopped());
        const timer = setTimeout(() => finish(reject, new FeedError(TIME_ERROR)), TIMEOUT);
        const fail = () => finish(reject, new FeedError(NETWORK_ERROR));
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = ({data}) => {
            if (data?.error) return finish(reject, new FeedError(messages.has(data.error) ? data.error : NETWORK_ERROR));
            if (!(data?.file instanceof File) || data.file.size < 1 || data.file.size > MEDIA_LIMIT) return fail();
            const hls = /\.m3u8$/i.test(url.pathname);
            const ext = /\.webm$/i.test(url.pathname) ? 'webm' : 'mp4';
            const name = hls ? 'HLS-segment.mp4' : 'HTTPS-clip.' + ext;
            if (data.kind !== (hls ? 'hls' : 'direct') || data.file.name !== name ||
                data.file.type !== 'video/' + ext) return fail();
            finish(resolve, data);
        };
        signal?.addEventListener('abort', abort, {once:true});
        try { worker.postMessage(url.href); }
        catch { fail(); }
    });
}
