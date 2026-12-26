// VideoBench · opt-in HTTPS import. Only the dedicated worker reads playlists
// and child URLs. The page receives bounded clips or numeric variant details.
const MEDIA_LIMIT = 20 * 1024 * 1024;
const MANIFEST_LIMIT = 128 * 1024;
const INIT_LIMIT = 1024 * 1024;
const TIMEOUT = 15000;
const URL_ERROR = 'Use a public HTTPS URL ending in .mp4, .webm or .m3u8, without a login, custom port or fragment.';
const HLS_ERROR = 'Choose clear same-origin fMP4 playlists with an init file and a 1–4 second segment. Keys, byte ranges and alternate media groups are unsupported.';
const HLS_TS_ERROR = 'This HLS playlist uses MPEG-TS segments. URL previews require fMP4. To inspect a local .ts file, open MPEG-TS and choose Scan A or Scan B on an empty deck.';
const HLS_LENGTH_ERROR = 'No 1–4 second segment is available for preview. Choose another playlist or export with a 2-second target.';
const VARIANT_LIMIT = 32;
const CHOICE_ERROR = 'Discover the HLS master first and choose two different variants.';
const CHANGED_ERROR = 'The HLS master or variant order changed. Discover the variants again.';
const CLOCK_ERROR = 'These variants have no verified overlapping video window. Try another pair.';
const NETWORK_ERROR = 'Could not read this clip. Check the URL and CORS access. Redirects and logins are unsupported.';
const TIME_ERROR = 'The HTTPS clip took too long to load. Try a shorter or smaller sample.';
const MEDIA_ERROR = 'The response is not a supported, self-contained MP4 or WebM clip.';
const SIZE_ERROR = 'Choose a clip no larger than 20 MiB.';
const LIST_SIZE_ERROR = 'Playlist exceeds 128 KiB.';
const INIT_SIZE_ERROR = 'HLS initialization exceeds 1 MiB.';
const messages = new Set([URL_ERROR, HLS_ERROR, HLS_TS_ERROR, HLS_LENGTH_ERROR, NETWORK_ERROR, TIME_ERROR, MEDIA_ERROR,
    SIZE_ERROR, LIST_SIZE_ERROR, INIT_SIZE_ERROR, CHOICE_ERROR, CHANGED_ERROR, CLOCK_ERROR]);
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

function manifest(bytes) {
    let text;
    try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
    catch { invalid(HLS_ERROR); }
    const lines = text.split(/\r?\n/);
    if (lines.shift() !== '#EXTM3U' || lines.length > 4096) invalid(HLS_ERROR);
    if (lines.some(line=>line.length > 4096 || /[\u0000-\u001f\u007f]/.test(line))) invalid(HLS_ERROR);
    return lines.filter(line=>line && (!line.startsWith('#') || line.startsWith('#EXT')));
}

// No free-form playlist strings enter the page. Unknown attributes, rendition
// groups, URI-bearing tags and all encryption directives fail closed.
function variantInfo(line) {
    const attrs = new Map();
    const pattern = /([A-Z-]+)=("[A-Za-z0-9., -]+"|[A-Za-z0-9.-]+)(?:,|$)/y;
    let pos = '#EXT-X-STREAM-INF:'.length;
    if (line.endsWith(',')) invalid(HLS_ERROR);
    while (pos < line.length) {
        pattern.lastIndex = pos;
        const match = pattern.exec(line);
        if (!match || attrs.has(match[1])) invalid(HLS_ERROR);
        const [,key,value] = match;
        const accepted = {
            'BANDWIDTH':/^[1-9]\d{0,9}$/, 'AVERAGE-BANDWIDTH':/^[1-9]\d{0,9}$/,
            'RESOLUTION':/^[1-9]\d{0,4}x[1-9]\d{0,4}$/, 'FRAME-RATE':/^\d{1,3}(?:\.\d{1,3})?$/,
            'CODECS':/^"[a-zA-Z0-9.-]+(?:, *[a-zA-Z0-9.-]+)*"$/,
            'CLOSED-CAPTIONS':/^NONE$/, 'VIDEO-RANGE':/^(?:SDR|HLG|PQ)$/
        };
        if (!accepted[key]?.test(value)) invalid(HLS_ERROR);
        attrs.set(key,value);
        pos = pattern.lastIndex;
    }
    if (!attrs.has('BANDWIDTH')) invalid(HLS_ERROR);
    const [width,height] = (attrs.get('RESOLUTION') || '0x0').split('x').map(Number);
    return {width,height,bandwidth:Number(attrs.get('BANDWIDTH'))};
}

function master(lines, root) {
    const options = [], seen = new Set([root.href]);
    for (let i=0;i<lines.length;i++) {
        const line = lines[i];
        if (/^#EXT-X-(?:VERSION:\d+|INDEPENDENT-SEGMENTS)$/.test(line)) continue;
        if (!line.startsWith('#EXT-X-STREAM-INF:') || options.length >= VARIANT_LIMIT) invalid(HLS_ERROR);
        const info = variantInfo(line);
        const url = publicURL(lines[++i],root);
        if (!/\.m3u8$/i.test(url.pathname) || seen.has(url.href)) invalid(HLS_ERROR);
        seen.add(url.href);
        options.push({info,url,line});
    }
    if (!options.length) invalid(HLS_ERROR);
    return options;
}

async function fingerprint(root, options) {
    const input = JSON.stringify([root.href,...options.map(({url,line})=>[url.href,line])]);
    const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
}

// Validate every media URI before following a map or segment. The segment
// ordinals are only candidates. Actual fMP4 clocks must also overlap.
function playlist(lines, root) {
    let init, waiting, end = false, offset = 0, index = 0, sequence, discontinuity, anchor;
    const picks = [];
    for (const line of lines) {
        if (end) invalid(HLS_ERROR);
        const map = /^#EXT-X-MAP:URI="([^"]+)"$/.exec(line);
        if (map) {
            if (init || waiting !== undefined) invalid(HLS_ERROR);
            init = publicURL(map[1], root);
            if (!/\.(?:mp4|m4s)$/i.test(init.pathname)) invalid(HLS_ERROR);
        } else if (/^#EXT-X-(?:MEDIA|DISCONTINUITY)-SEQUENCE:\d+$/.test(line)) {
            const number = Number(line.split(':')[1]);
            const media = line.startsWith('#EXT-X-MEDIA-');
            if (index || !Number.isSafeInteger(number+4096) ||
                (media ? sequence : discontinuity) !== undefined) invalid(HLS_ERROR);
            if (media) sequence = number;
            else discontinuity = number;
        } else if (/^#EXT-X-PROGRAM-DATE-TIME:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(line)) {
            const start = Date.parse(line.slice(line.indexOf(':')+1))/1000 - offset;
            if (!Number.isFinite(start) || (anchor !== undefined && Math.abs(start-anchor) > .05)) invalid(HLS_ERROR);
            anchor = start;
        } else if (/^#EXT-X-(?:VERSION|TARGETDURATION):\d+$/.test(line) ||
                   /^#EXT-X-(?:PLAYLIST-TYPE:(?:VOD|EVENT)|INDEPENDENT-SEGMENTS)$/.test(line)) {
            continue;
        } else if (line === '#EXT-X-ENDLIST') {
            end = true;
        } else if (line.startsWith('#EXTINF:')) {
            const duration = /^#EXTINF:(\d{1,6}(?:\.\d{1,9})?),/.exec(line);
            if (waiting !== undefined || !duration) invalid(HLS_ERROR);
            waiting = Number(duration[1]);
        } else {
            if (line.startsWith('#') || waiting === undefined) invalid(HLS_ERROR);
            const segment = publicURL(line, root);
            if (!init && /\.ts$/i.test(segment.pathname)) invalid(HLS_TS_ERROR);
            if (!init || !/\.(?:m4s|mp4|cmfv)$/i.test(segment.pathname) || init.href === segment.href) invalid(HLS_ERROR);
            if (waiting >= 1 && waiting <= 4) picks.push({init,segment,duration:waiting,offset,seq:(sequence ?? 0)+index});
            offset += waiting;
            index++;
            waiting = undefined;
        }
    }
    if (!index || waiting !== undefined) invalid(HLS_ERROR);
    if (!picks.length) invalid(HLS_LENGTH_ERROR);
    return {picks,anchor,discontinuity:discontinuity ?? 0};
}

function candidates(a,b) {
    if (a.discontinuity !== b.discontinuity) invalid(CLOCK_ERROR);
    const wall = a.anchor !== undefined && b.anchor !== undefined;
    let i = 0, j = 0;
    while (i < a.picks.length && j < b.picks.length) {
        const x = a.picks[i], y = b.picks[j];
        const left = wall ? a.anchor + x.offset : x.seq;
        const right = wall ? b.anchor + y.offset : y.seq;
        if (left + (wall ? x.duration : 1) <= right) i++;
        else if (right + (wall ? y.duration : 1) <= left) j++;
        else return [x,y];
    }
    invalid(CLOCK_ERROR);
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

// Read the selected video track's fragment clock. Track IDs and timescales
// can differ across variants. Sequence numbers alone don't establish sync.
function videoRange(header, payload, duration) {
    const view = bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    const fourcc = (v,pos)=>String.fromCharCode(v.getUint8(pos),v.getUint8(pos+1),v.getUint8(pos+2),v.getUint8(pos+3));
    let budget = 4096;
    function boxes(v, kind, start=0) {
        const out = [];
        for (let pos=start;pos<v.byteLength;) {
            if (--budget < 0 || v.byteLength-pos < 8) invalid(HLS_ERROR);
            const size = v.getUint32(pos), tag = fourcc(v,pos+4);
            if (size < 8 || size > v.byteLength-pos ||
                ['pssh','senc','saiz','saio','encv','enca','sinf'].includes(tag)) invalid(HLS_ERROR);
            if (tag === kind) out.push(new DataView(v.buffer,v.byteOffset+pos+8,size-8));
            pos += size;
        }
        return out;
    }
    function one(v,kind) {
        const list = boxes(v,kind);
        if (list.length !== 1) invalid(CLOCK_ERROR);
        return list[0];
    }
    try {
        const moov = one(view(header),'moov');
        let id, hz;
        for (const track of boxes(moov,'trak')) {
            const mdia = one(track,'mdia');
            const stsd = one(one(one(mdia,'minf'),'stbl'),'stsd');
            if (stsd.byteLength < 8 || !stsd.getUint32(4)) invalid(HLS_ERROR);
            boxes(stsd,'',8); // Check for protected sample entries, including audio.
            if (!duration) continue;
            if (fourcc(one(mdia,'hdlr'),8) !== 'vide') continue;
            if (id !== undefined) invalid(CLOCK_ERROR);
            const tkhd = one(track,'tkhd'), mdhd = one(mdia,'mdhd');
            if (tkhd.getUint8(0)>1 || mdhd.getUint8(0)>1) invalid(CLOCK_ERROR);
            id = tkhd.getUint32(tkhd.getUint8(0) ? 20 : 12);
            hz = mdhd.getUint32(mdhd.getUint8(0) ? 20 : 12);
        }
        if (!duration) return null;
        if (!hz || !id) invalid(CLOCK_ERROR);
        const moof = one(view(payload),'moof');
        const tracks = boxes(moof,'traf').filter(t=>one(t,'tfhd').getUint32(4) === id);
        if (tracks.length !== 1) invalid(CLOCK_ERROR);
        const tfhd = one(tracks[0],'tfhd'), tfdt = one(tracks[0],'tfdt'), run = one(tracks[0],'trun');
        if (tfdt.getUint8(0)>1 || run.getUint8(0)>1) invalid(CLOCK_ERROR);
        const start = tfdt.getUint8(0) ? Number(tfdt.getBigUint64(4)) : tfdt.getUint32(4);
        const flags = tfhd.getUint32(0), fields = run.getUint32(0) & 0xffffff;
        const count = run.getUint32(4);
        if (!count || count>4096 || (fields & ~0xf05)) invalid(CLOCK_ERROR);
        let step;
        if (!(fields & 256)) {
            if (flags & 8) step = tfhd.getUint32(8+(flags & 1 ? 8 : 0)+(flags & 2 ? 4 : 0));
            else step = boxes(one(moov,'mvex'),'trex').find(t=>t.getUint32(4) === id)?.getUint32(12);
        }
        let pos = 8+(fields & 1 ? 4 : 0)+(fields & 4 ? 4 : 0), time=start, lo=Infinity, hi=-Infinity;
        for (let n=0;n<count;n++) {
            if (fields & 256) { step=run.getUint32(pos); pos+=4; }
            if (!step) invalid(CLOCK_ERROR);
            if (fields & 512) pos+=4;
            if (fields & 1024) pos+=4;
            let pts = time;
            if (fields & 2048) {
                pts += run.getUint8(0) ? run.getInt32(pos) : run.getUint32(pos);
                pos+=4;
            }
            lo=Math.min(lo,pts);
            hi=Math.max(hi,pts+step);
            time+=step;
        }
        if (pos!==run.byteLength || !Number.isSafeInteger(time) || !Number.isSafeInteger(hi) ||
            Math.abs((time-start)/hz-duration)>.1 || Math.abs((hi-lo)/hz-duration)>.1) invalid(CLOCK_ERROR);
        return {start:lo/hz,end:hi/hz};
    } catch (error) {
        if (error instanceof FeedError) throw error;
        invalid(CLOCK_ERROR);
    }
}

async function clip({init,segment,duration},signal,paired=false) {
    const header = await read(init,'init',INIT_LIMIT,signal);
    checkMP4(header,'init');
    const payload = await read(segment,'segment',MEDIA_LIMIT-header.length,signal);
    checkMP4(payload,'segment');
    const range = videoRange(header,payload,paired ? duration : null);
    const file = new File([header,payload],'HLS-segment.mp4',{type:'video/mp4'});
    return {result:{file,kind:'hls',name:'HLS segment',duration},range};
}

function selection(ids, count) {
    return Array.isArray(ids) && ids.length===2 && ids[0]!==ids[1] &&
        [ids[0],ids[1]].every(id=>Number.isInteger(id) && id>=0 && id<count);
}

async function download({raw,discover,variants,mapping}, signal) {
    const root = validateFeedURL(raw);
    if (/\.m3u8$/i.test(root.pathname)) {
        const list = async url=>manifest(await read(url,'playlist',MANIFEST_LIMIT,signal));
        const lines = await list(root);
        if (!lines.some(line=>line.startsWith('#EXT-X-STREAM-INF:'))) {
            if (variants) invalid(CHANGED_ERROR);
            return (await clip(playlist(lines,root).picks[0],signal)).result;
        }
        if (!discover && !variants) invalid(HLS_ERROR);
        const options = master(lines,root);
        const media = async ({url})=>playlist(await list(url),url);
        if (discover) {
            if (options.length===1) return (await clip((await media(options[0])).picks[0],signal)).result;
            return {kind:'master',variants:options.map(v=>v.info),mapping:await fingerprint(root,options)};
        }
        if (mapping !== await fingerprint(root,options)) invalid(CHANGED_ERROR);
        if (!selection(variants,options.length)) invalid(CHOICE_ERROR);
        // Check both complete playlists before either init or segment GET.
        const [x,y] = candidates(await media(options[variants[0]]), await media(options[variants[1]]));
        const a = await clip(x,signal,true), b = await clip(y,signal,true);
        if (a.range.start>=b.range.end || b.range.start>=a.range.end) invalid(CLOCK_ERROR);
        return {kind:'pair',a:a.result,b:b.result};
    }
    if (variants) invalid(CHOICE_ERROR);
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

// Keep only a digest of the most recent discovery in memory. A refreshed
// master must have the same root, attributes and URI at every numeric index.
let discovery;
export async function loadFeed(raw, {signal,discover=false,variants} = {}) {
    const url = validateFeedURL(raw);
    const stopped = () => new DOMException('HTTPS import cancelled.', 'AbortError');
    if (signal?.aborted) throw stopped();
    const hls = /\.m3u8$/i.test(url.pathname);
    if (typeof discover !== 'boolean' || (variants!==undefined && (discover || !hls ||
        !discovery?.mapping || !selection(variants,discovery.count)))) invalid(CHOICE_ERROR);
    if (discover) discovery = {};
    const selected = discovery;
    return new Promise((resolve, reject) => {
        let worker;
        try { worker = new Worker(import.meta.url, {type:'module',credentials:'omit'}); }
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
        const accept = entry=>{
            const {file,kind,duration} = entry ?? {};
            const ext = /\.webm$/i.test(url.pathname) ? 'webm' : 'mp4';
            const name = hls ? 'HLS-segment.mp4' : 'HTTPS-clip.' + ext;
            if (!(file instanceof File) || file.size<1 || file.size>MEDIA_LIMIT || file.name!==name ||
                file.type!=='video/'+ext || kind!==(hls ? 'hls' : 'direct') ||
                (hls ? !Number.isFinite(duration) || duration<1 || duration>4 : duration!==null)) return null;
            return {kind,file,duration,name:hls ? 'HLS segment' : 'HTTPS clip'};
        };
        worker.onmessage = ({data}) => {
            if (finished) return;
            if ((discover || variants) && selected!==discovery) return finish(reject,stopped());
            if (data?.error) {
                if (data.error===CHANGED_ERROR) discovery=undefined;
                return finish(reject, new FeedError(messages.has(data.error) ? data.error : NETWORK_ERROR));
            }
            if (discover && hls && data?.kind==='master') {
                const options = data.variants;
                if (!Array.isArray(options) || options.length<2 || options.length>VARIANT_LIMIT ||
                    typeof data.mapping!=='string' || !/^[a-f0-9]{64}$/.test(data.mapping)) return fail();
                const rows = [];
                for (const option of options) {
                    const {width,height,bandwidth} = option ?? {};
                    if (![width,height,bandwidth].every(Number.isSafeInteger) ||
                        width<0 || height<0 || width>99999 || height>99999 || !!width!==!!height ||
                        bandwidth<1 || bandwidth>9999999999) return fail();
                    const size = width ? width+'×'+height+' · ' : '';
                    rows.push({id:rows.length,bandwidth,label:'Variant '+(rows.length+1)+' · '+size+bandwidth/1000+' kb/s'});
                }
                discovery={mapping:data.mapping,count:rows.length};
                return finish(resolve,{kind:'master',variants:rows});
            }
            if (variants) {
                const a=accept(data?.a), b=accept(data?.b);
                if (data?.kind!=='pair' || !a || !b) return fail();
                return finish(resolve,{kind:'pair',a,b});
            }
            const result=accept(data);
            return result ? finish(resolve,result) : fail();
        };
        signal?.addEventListener('abort', abort, {once:true});
        try { worker.postMessage({raw:url.href,discover,variants,mapping:variants ? selected.mapping : undefined}); }
        catch { fail(); }
    });
}
